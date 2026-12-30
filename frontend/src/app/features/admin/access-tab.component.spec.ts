import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import {
  AccessModuleDef,
  AccessProfileSummary,
  ProfileGrants,
  User,
  UserAccess,
} from '../../core/models';
import { AccessTabComponent } from './access-tab.component';
import { AccessService } from './access.service';
import { answer, choose, pickOption, settle } from './access/testing';

const MODULES: AccessModuleDef[] = [
  { key: 'home', label: 'Home', scoped: false },
  { key: 'tickets', label: 'Tickets', scoped: false },
  { key: 'ask', label: 'IT help', scoped: false },
  { key: 'tasks', label: 'Tasks (Board, Timeline, Table)', scoped: true },
  { key: 'workload', label: 'Workload', scoped: true },
  { key: 'inventory', label: 'Inventory', scoped: false },
  { key: 'stocktake', label: 'Stocktake', scoped: false },
  { key: 'huddles', label: 'Huddles', scoped: false },
  { key: 'leave', label: 'Leave', scoped: true },
  { key: 'requests', label: 'Requests', scoped: false },
  { key: 'admin', label: 'Admin', scoped: false },
];

function grants(level: 'hidden' | 'view' | 'edit' | 'manage' = 'edit'): ProfileGrants {
  const out = {} as ProfileGrants;
  for (const m of MODULES) {
    out[m.key] = { level, scope: m.scoped ? 'everyone' : null };
  }
  out['admin'] = { level: 'manage', scope: null };
  return out;
}

const ENGINEER: AccessProfileSummary = { id: 1, name: 'Engineer', user_count: 3, grants: grants() };
const HEAD: AccessProfileSummary = { id: 2, name: 'Head', user_count: 1, grants: grants('manage') };

const USERS: User[] = [
  { id: 10, email: 'alice@example.com', full_name: 'Alice', role: 'engineer', title: '', status: 'active', profile_id: 1, has_overrides: true },
  { id: 11, email: 'bob@example.com', full_name: 'Bob', role: 'engineer', title: '', status: 'disabled', profile_id: 2 },
];

const ALICE_ACCESS: UserAccess = {
  profile_id: 1,
  overrides: { tasks: { level: 'manage', scope: null } },
  effective: {},
};

const BOB_ACCESS: UserAccess = {
  profile_id: 2,
  overrides: {},
  effective: {},
};

describe('AccessTabComponent', () => {
  let fixture: ComponentFixture<AccessTabComponent>;
  let el: HTMLElement;
  let service: jasmine.SpyObj<AccessService>;
  let startViewAs: jasmine.Spy;
  const refusal = { error: { detail: 'This would leave nobody able to manage Admin.' } };

  beforeEach(async () => {
    service = jasmine.createSpyObj<AccessService>('AccessService', [
      'listModules', 'listProfiles', 'createProfile', 'updateProfile', 'deleteProfile', 'setUserProfile', 'getUserAccess', 'setUserOverrides', 'resetToProfile',
    ]);
    service.listModules.and.resolveTo(MODULES);
    service.listProfiles.and.resolveTo([ENGINEER, HEAD]);
    service.updateProfile.and.callFake(async (id, patch) => {
      const p = id === 1 ? ENGINEER : HEAD;
      return { ...p, name: patch.name ?? p.name, grants: { ...p.grants, ...patch.grants } as ProfileGrants };
    });
    service.createProfile.and.callFake(async (name) => ({ ...ENGINEER, id: 3, name, user_count: 0 }));
    service.deleteProfile.and.resolveTo();
    service.getUserAccess.and.callFake(async (id) => (id === 10 ? ALICE_ACCESS : BOB_ACCESS));
    service.setUserProfile.and.resolveTo(ALICE_ACCESS);
    service.setUserOverrides.and.callFake(async (_id, overrides) => ({ ...ALICE_ACCESS, overrides }));
    service.resetToProfile.and.resolveTo({ ...ALICE_ACCESS, overrides: {} });
    startViewAs = jasmine.createSpy('startViewAs').and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        { provide: AccessService, useValue: service },
        { provide: ApiService, useValue: { get: () => of(USERS) } },
        { provide: AuthService, useValue: { user: () => ({ id: 99, full_name: 'Me' }), startViewAs } },
      ],
    });
    await open();
  });

  async function open(): Promise<void> {
    fixture = TestBed.createComponent(AccessTabComponent);
    el = fixture.nativeElement;
    await settle(fixture);
  }
  const row = (key: string, kind = 'grant-row'): HTMLElement => el.querySelector<HTMLElement>(`.${kind}[data-module="${key}"]`)!;
  const level = (of: HTMLElement): string => of.querySelector<HTMLInputElement>('input:checked')!.value;
  const pick = (of: HTMLElement, value: string): void => of.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click();
  const press = async (selector: string): Promise<void> => {
    el.querySelector<HTMLButtonElement>(selector)!.click();
    await settle(fixture);
  };
  const person = async (id: string): Promise<void> => {
    pickOption(el.querySelector<HTMLSelectElement>('.person-pick')!, id);
    await settle(fixture);
  };
  const profileSelect = (): HTMLSelectElement => el.querySelector<HTMLSelectElement>('.profile-sel')!;

  it('shows each profile with how many have it, and every module of the chosen one', () => {
    expect(Array.from(el.querySelectorAll('.choice')).map((c) => Array.from(c.children, (part) => part.textContent!.trim()).filter(Boolean).join(' '))).toEqual(['Engineer 3 people', 'Head 1 person']);
    expect(el.querySelectorAll('.grant-row').length).toBe(MODULES.length);
    expect(el.querySelector('.summary')!.textContent).toBe("Can manage 1 of 11 modules and edit 10. Sees everyone's work.");
  });

  it('offers a scope only where a module has one and is open', async () => {
    for (const key of ['tasks', 'workload', 'leave']) expect(row(key).querySelector('.scope-sel')).withContext(key).toBeTruthy();
    for (const key of ['home', 'admin']) expect(row(key).querySelector('.scope-sel')).withContext(key).toBeFalsy();
    pick(row('leave'), 'hidden');
    await settle(fixture);
    expect(row('leave').querySelector('.scope-sel')).toBeFalsy();
  });

  it('gathers changes and saves them in one request', async () => {
    pick(row('tickets'), 'manage');
    pickOption(row('tasks').querySelector('.scope-sel')!, 'own');
    await settle(fixture);
    expect(service.updateProfile).not.toHaveBeenCalled();
    expect(row('tickets').textContent).toContain('Was Edit');
    expect(row('tasks').textContent).toContain("Was everyone's tasks");
    expect(el.querySelector('.savebar')!.textContent).toContain('2 changes not saved, for 3 people');
    expect(el.querySelector('.savebar')!.textContent).toContain('Tickets and Tasks');

    await press('.save');
    expect(service.updateProfile).toHaveBeenCalledOnceWith(1, { grants: { tickets: { level: 'manage', scope: null }, tasks: { level: 'edit', scope: 'own' } } });
    expect(el.querySelector('.savebar')).toBeNull();
    expect(level(row('tickets'))).toBe('manage');
  });

  it('forgets a change that is put back, and all of them on Discard', async () => {
    pick(row('tickets'), 'view');
    await settle(fixture);
    pick(row('tickets'), 'edit');
    await settle(fixture);
    expect(el.querySelector('.savebar')).toBeNull();
    pick(row('tickets'), 'view');
    await settle(fixture);
    await press('.discard');
    expect(level(row('tickets'))).toBe('edit');
    expect(service.updateProfile).not.toHaveBeenCalled();
  });

  it('keeps what is not saved while another profile or another tab is looked at', async () => {
    pick(row('tickets'), 'view');
    await settle(fixture);
    await press('.choice:nth-child(2)');
    expect(level(row('tickets'))).toBe('manage');
    expect(el.querySelector('.savebar')).toBeNull();
    expect(el.querySelector('.choice')!.textContent).toContain('Not saved');
    fixture.destroy();
    await open();
    expect(level(row('tickets'))).toBe('view');
    expect(el.querySelector('.savebar')).toBeTruthy();
  });

  it('says why a save was refused and keeps the changes', async () => {
    service.updateProfile.and.rejectWith(refusal);
    pick(row('admin'), 'view');
    await settle(fixture);
    await press('.save');
    expect(el.querySelector('.savebar [role=alert]')!.textContent).toBe(refusal.error.detail);
    expect(level(row('admin'))).toBe('view');
    expect(row('admin').textContent).toContain('Was Manage');
  });

  it('renames in place, on Enter once', async () => {
    await press('button[aria-label="Rename Engineer"]');
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Profile name"]')!;
    input.value = '  Field   engineer ';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle(fixture);
    expect(service.updateProfile).toHaveBeenCalledOnceWith(1, { name: 'Field engineer' });
    expect(el.querySelector('.choice')!.textContent).toContain('Field engineer');
  });

  it('duplicates a profile and shows the copy', async () => {
    await choose(fixture, 'More for Engineer', 'Duplicate');
    await answer(fixture, 'Trainee');
    expect(service.createProfile).toHaveBeenCalledOnceWith('Trainee', 1);
    expect(el.querySelector('.choice.on')!.textContent).toContain('Trainee');
  });

  it('asks before it deletes a profile, and says why it cannot', async () => {
    service.deleteProfile.and.rejectWith({ error: { detail: 'People still have this profile. Give them another one first' } });
    await choose(fixture, 'More for Engineer', 'Delete profile');
    expect(service.deleteProfile).not.toHaveBeenCalled();
    await answer(fixture);
    expect(el.querySelector('dialog[open] [role=alert]')!.textContent).toBe('People still have this profile. Give them another one first');
    service.deleteProfile.and.resolveTo();
    await answer(fixture);
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelectorAll('.choice').length).toBe(1);
  });

  it('lists who has exceptions, and for one person only the modules that differ', async () => {
    expect(el.querySelectorAll('.open').length).toBe(1);
    await press('.open');
    expect(el.querySelectorAll('.override-row').length).toBe(1);
    expect(row('tasks', 'override-row').textContent).toContain('The profile gives Edit');
    await press('.all');
    expect(el.querySelectorAll('.override-row').length).toBe(MODULES.length);
    expect(row('tasks', 'override-row').classList).toContain('overridden');
    expect(row('home', 'override-row').classList).not.toContain('overridden');
  });

  it('does not offer "View as" for somebody inactive', async () => {
    await person('11');
    expect(el.querySelector<HTMLButtonElement>('.view-as-btn')!.disabled).toBeTrue();
  });

  it('puts the person\'s profile back when the change is refused', async () => {
    await person('10');
    expect(profileSelect().value).toBe('1');
    service.setUserProfile.and.rejectWith(refusal);
    pickOption(profileSelect(), '2');
    await settle(fixture);
    expect(el.textContent).toContain(refusal.error.detail);
    expect(profileSelect().value).toBe('1');
  });

  it('puts an exception back when it is refused', async () => {
    await person('10');
    service.setUserOverrides.and.rejectWith(refusal);
    pick(row('tasks', 'override-row'), 'view');
    await settle(fixture);
    expect(el.textContent).toContain(refusal.error.detail);
    expect(level(row('tasks', 'override-row'))).toBe('manage');
  });

  it('saves quick changes one after another, so that none is lost', async () => {
    await person('10');
    await press('.all');
    pick(row('home', 'override-row'), 'edit');
    pickOption(row('tasks', 'override-row').querySelector('.scope-sel')!, 'roles');
    await settle(fixture);
    expect(service.setUserOverrides.calls.allArgs()).toEqual([
      [10, { tasks: { level: 'manage', scope: null }, home: { level: 'edit', scope: null } }],
      [10, { home: { level: 'edit', scope: null }, tasks: { level: 'manage', scope: 'roles' } }],
    ]);
    expect(level(row('home', 'override-row'))).toBe('edit');
    expect(level(row('tasks', 'override-row'))).toBe('manage');
  });

  it('takes an exception away with "Profile", and all of them from the menu', async () => {
    await person('10');
    pick(row('tasks', 'override-row'), '');
    await settle(fixture);
    expect(service.setUserOverrides).toHaveBeenCalledOnceWith(10, {});
    expect(el.querySelector('.count')!.textContent).toBe('Exactly what Engineer gives.');
    await person('');
    await person('10');
    await choose(fixture, 'More for Alice', 'Remove every exception');
    expect(service.resetToProfile).not.toHaveBeenCalled();
    await answer(fixture);
    expect(service.resetToProfile).toHaveBeenCalledOnceWith(10);
  });

  it('never shows a late answer under somebody else', async () => {
    let late!: (value: UserAccess) => void;
    service.getUserAccess.and.callFake((id) => (id === 10 ? new Promise<UserAccess>((resolve) => (late = resolve)) : Promise.resolve(BOB_ACCESS)));
    pickOption(el.querySelector<HTMLSelectElement>('.person-pick')!, '10');
    fixture.detectChanges();
    await person('11');
    expect(profileSelect().value).toBe('2');
    late(ALICE_ACCESS);
    await settle(fixture);
    expect(profileSelect().value).toBe('2');
  });

  it('never shows a late refusal under somebody else', async () => {
    await person('10');
    let refuse!: (err: unknown) => void;
    service.setUserProfile.and.returnValue(new Promise<UserAccess>((_resolve, reject) => (refuse = reject)));
    pickOption(profileSelect(), '2');
    fixture.detectChanges();
    expect(profileSelect().disabled).toBeTrue();
    await person('11');
    expect(profileSelect().disabled).toBeFalse();
    refuse(refusal);
    await settle(fixture);
    expect(profileSelect().value).toBe('2');
    expect(el.textContent).not.toContain(refusal.error.detail);
  });
});
