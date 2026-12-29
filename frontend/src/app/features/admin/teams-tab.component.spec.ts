import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Org, User } from '../../core/models';
import { OrgService } from './org.service';
import { answer, choose, pickOption, settle } from './access/testing';
import { TeamsTabComponent } from './teams-tab.component';

const USERS: User[] = [
  { id: 1, email: 'alice@example.com', full_name: 'Alice', role: 'engineer', title: '', status: 'active' },
  { id: 2, email: 'bob@example.com', full_name: 'Bob', role: 'engineer', title: '', status: 'active', job_title_id: 6 },
  { id: 3, email: 'cy@example.com', full_name: 'Cy', role: 'engineer', title: '', status: 'active' },
];

const ORG: Org = {
  titles: [
    { id: 5, name: 'Engineer', sort: 0 },
    { id: 6, name: 'Analyst', sort: 1 },
  ],
  teams: [
    {
      id: 1,
      name: 'Desktop',
      leader_id: null,
      roles: [{ id: 10, name: 'Networks', lead_id: 1, member_ids: [] }],
    },
    {
      id: 2,
      name: 'Field',
      leader_id: 2,
      roles: [{ id: 20, name: 'Builds', lead_id: 1, member_ids: [2] }],
    },
  ],
};

describe('TeamsTabComponent', () => {
  let fixture: ComponentFixture<TeamsTabComponent>;
  let el: HTMLElement;
  let org: jasmine.SpyObj<OrgService>;

  beforeEach(async () => {
    org = jasmine.createSpyObj<OrgService>('OrgService', ['load', 'updateTeam', 'deleteTeam', 'createRole', 'setRoleMembers', 'reorderTitles', 'updateRole']);
    org.load.and.resolveTo(ORG);
    org.reorderTitles.and.resolveTo([]);
    TestBed.configureTestingModule({
      providers: [
        { provide: OrgService, useValue: org },
        { provide: ApiService, useValue: { get: () => of(USERS) } },
      ],
    });
    fixture = TestBed.createComponent(TeamsTabComponent);
    el = fixture.nativeElement;
    await settle(fixture);
  });

  const card = (i: number): HTMLElement => el.querySelectorAll<HTMLElement>('.team-card')[i];
  const shown = (select: Element): string => (select as HTMLSelectElement).selectedOptions[0].textContent!;

  it('has a card for each team with its leader, its leads and its members', () => {
    expect(el.querySelectorAll('.team-card').length).toBe(2);
    expect(shown(card(0).querySelector('.leader-pick')!)).toBe('Nobody yet');
    expect(shown(card(1).querySelector('.leader-pick')!)).toBe('Bob');
    expect(shown(card(0).querySelector('.lead-pick')!)).toBe('Alice');
    expect(shown(card(1).querySelector('.lead-pick')!)).toBe('Alice');
    expect(card(1).querySelector('.member')!.textContent).toContain('Bob');
    expect(card(1).textContent).toContain('2 people in 1 role');
  });

  it('renames a team once, when the field is left', async () => {
    card(0).querySelector<HTMLButtonElement>('button[aria-label="Rename Desktop"]')!.click();
    await settle(fixture);
    const input = card(0).querySelector<HTMLInputElement>('input[aria-label="Team name"]')!;
    input.value = 'Desktop IT';
    input.dispatchEvent(new Event('input'));
    expect(org.updateTeam).not.toHaveBeenCalled();
    input.dispatchEvent(new Event('blur'));
    await settle(fixture);
    expect(org.updateTeam).toHaveBeenCalledOnceWith(1, { name: 'Desktop IT' });
  });

  it('moves a person into the new role before taking them out of the old one', async () => {
    await choose(fixture, 'Bob, in Builds', 'Move to Networks, Desktop');
    expect(org.setRoleMembers.calls.allArgs()).toEqual([[10, [2]], [20, []]]);
  });

  it('puts the new role back when the person cannot leave the old one', async () => {
    org.setRoleMembers.and.callFake((id) => (id === 20 ? Promise.reject({}) : Promise.resolve({} as never)));
    await choose(fixture, 'Bob, in Builds', 'Move to Networks, Desktop');
    expect(org.setRoleMembers.calls.allArgs()).toEqual([[10, [2]], [20, []], [10, []]]);
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Could not move Bob to Networks.');
  });

  it('shows who is in no team and puts them in a role', async () => {
    expect(Array.from(el.querySelectorAll('.unplaced')).map((p) => p.textContent!.trim())).toEqual(['CCy']);
    await choose(fixture, 'Cy, not in a team', 'Add to Builds, Field');
    expect(org.setRoleMembers).toHaveBeenCalledOnceWith(20, [2, 3]);
  });

  it('sets and clears a leader', async () => {
    pickOption(card(1).querySelector('.leader-pick')!, '');
    await settle(fixture);
    expect(org.updateTeam).toHaveBeenCalledOnceWith(2, { leader_id: null });
  });

  it('asks before it deletes a team, and says why it cannot', async () => {
    org.deleteTeam.and.rejectWith({ error: { detail: "Remove this team's roles first" } });
    await choose(fixture, 'More for Field', 'Delete team');
    expect(org.deleteTeam).not.toHaveBeenCalled();
    await answer(fixture);
    expect(el.querySelector('dialog[open] [role=alert]')!.textContent).toBe("Remove this team's roles first");
  });

  it('counts who holds each job title and reorders them from the keyboard', async () => {
    expect(Array.from(el.querySelectorAll('.held')).map((h) => h.textContent)).toEqual(['Nobody', '1 person']);
    fixture.autoDetectChanges(); // drawn as in the app, so that what waits for the next drawing sees it
    const grip = el.querySelector<HTMLButtonElement>('#grip-title-5')!;
    grip.focus();
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(org.reorderTitles).not.toHaveBeenCalled();
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await settle(fixture);
    expect(org.reorderTitles).toHaveBeenCalledOnceWith([6, 5]);
    expect(document.activeElement?.id).toBe('grip-title-5');
  });
});
