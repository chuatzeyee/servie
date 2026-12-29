import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AccessProfileSummary, AppSettings, ProfileGrants, User } from '../../core/models';
import { APP_SETTINGS } from './settings-fixtures';
import { PeopleTabComponent } from './people-tab.component';
import { AccessService } from './access.service';
import { OrgService } from './org.service';
import { SettingsService } from './settings.service';

const ENGINEER: AccessProfileSummary = {
  id: 1,
  name: 'Engineer',
  user_count: 3,
  grants: {} as ProfileGrants,
};
const HEAD: AccessProfileSummary = { id: 2, name: 'Head', user_count: 1, grants: {} as ProfileGrants };

const ALICE: User = {
  id: 10,
  email: 'alice@example.com',
  full_name: 'Alice',
  role: 'engineer',
  title: '',
  status: 'active',
  profile_id: 1,
};
const ME: User = {
  id: 99,
  email: 'me@example.com',
  full_name: 'Me',
  role: 'admin',
  title: '',
  status: 'active',
  profile_id: 2,
};
// Disabled, on a profile (Engineer) that isn't the joiner default (Head, in SETTINGS
// below): re-activating her must not swap her onto the joiner profile.
const ERIN: User = {
  id: 30,
  email: 'erin@example.com',
  full_name: 'Erin',
  role: 'engineer',
  title: '',
  status: 'disabled',
  profile_id: 1,
};
const DAVE: User = {
  id: 20,
  email: 'dave@example.com',
  full_name: 'Dave',
  role: 'engineer',
  title: '',
  status: 'pending',
  profile_id: null,
};
// Deliberately NOT the Engineer profile (id 1) -- a fixture where the joiner
// default and "the profile named Engineer" coincide can't tell the old
// hardcoded-name-match bug apart from the fix.
const SETTINGS: AppSettings = {
  ...APP_SETTINGS,
  approval_required: true,
  approval_optional: true,
  session_hours: 12,
  default_profile_id: 2, // Head
  modules_off: [],
};

describe('PeopleTabComponent', () => {
  let fixture: ComponentFixture<PeopleTabComponent>;
  let setUserProfileSpy: jasmine.Spy;
  let postSpy: jasmine.Spy;
  let patchSpy: jasmine.Spy;
  let deleteSpy: jasmine.Spy;
  let users: User[];

  async function setup(): Promise<void> {
    fixture = TestBed.createComponent(PeopleTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    setUserProfileSpy = jasmine.createSpy('setUserProfile').and.returnValue(Promise.resolve({}));
    users = [ALICE, ME, DAVE, ERIN];
    patchSpy = jasmine.createSpy('patch').and.returnValue(of({}));
    deleteSpy = jasmine.createSpy('delete').and.returnValue(of({}));
    postSpy = jasmine.createSpy('post').and.returnValue(of({}));

    await TestBed.configureTestingModule({
      imports: [PeopleTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: ApiService,
          useValue: {
            get: () => of(users),
            post: postSpy,
            patch: patchSpy,
            delete: deleteSpy,
          },
        },
        { provide: AuthService, useValue: { user: () => ME } },
        {
          provide: AccessService,
          useValue: {
            listProfiles: () => Promise.resolve([ENGINEER, HEAD]),
            setUserProfile: setUserProfileSpy,
          },
        },
        { provide: OrgService, useValue: { load: () => Promise.resolve({ titles: [], teams: [] }) } },
        { provide: SettingsService, useValue: { load: () => Promise.resolve(SETTINGS) } },
      ],
    }).compileComponents();

    await setup();
  });

  const page = (): HTMLElement => fixture.nativeElement;

  async function settle(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    }
  }

  function row(name: string): HTMLElement {
    return Array.from(page().querySelectorAll<HTMLElement>('.row')).find((r) => r.textContent?.includes(name))!;
  }

  async function choose(name: string, item: string): Promise<void> {
    page().querySelector<HTMLButtonElement>(`[aria-label="More for ${name}"]`)!.click();
    await settle();
    Array.from(page().querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find((b) => b.textContent?.trim() === item)!.click();
    await settle();
  }

  const itemsFor = (name: string): string[] => {
    const button = page().querySelector<HTMLButtonElement>(`[aria-label="More for ${name}"]`)!;
    button.click();
    fixture.detectChanges();
    return Array.from(row(name).querySelectorAll('[role=menuitem]')).map((b) => b.textContent!.trim());
  };

  function pick(select: HTMLSelectElement, label: string): void {
    select.selectedIndex = Array.from(select.options).findIndex((o) => o.text === label);
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges(); // as the app does after every event, before the server can answer
  }

  it('reverts the profile select and shows the server message on a 409', async () => {
    setUserProfileSpy.and.returnValue(Promise.reject({ error: { detail: 'This would leave nobody able to manage Admin.' } }));
    const select = row('Alice').querySelector<HTMLSelectElement>('.profile-sel')!;
    expect(select.selectedOptions[0].text).toBe('Engineer');

    pick(select, 'Head');
    await settle();

    expect(page().querySelector('.notice')?.textContent).toContain('This would leave nobody able to manage Admin.');
    expect(row('Alice').querySelector<HTMLSelectElement>('.profile-sel')!.selectedOptions[0].text).toBe('Engineer');
  });

  it("starts a pending person on the joiner profile from the settings, and only them", () => {
    expect(row('Dave').querySelector<HTMLSelectElement>('.profile')!.selectedOptions[0].text).toBe('Head');
    expect(row('Alice').querySelector<HTMLSelectElement>('.profile-sel')!.selectedOptions[0].text).toBe('Engineer');
  });

  it('approves a pending person with the profile that is chosen', async () => {
    const button = page().querySelector<HTMLButtonElement>('[aria-label="Approve Dave"]')!;
    button.click();
    await settle();
    expect(postSpy).toHaveBeenCalledWith('/users/20/approve', { profile_id: HEAD.id });

    pick(row('Dave').querySelector<HTMLSelectElement>('.profile')!, 'Engineer');
    await settle();
    page().querySelector<HTMLButtonElement>('[aria-label="Approve Dave"]')!.click();
    await settle();
    expect(postSpy).toHaveBeenCalledWith('/users/20/approve', { profile_id: ENGINEER.id });
  });

  it('shows the server message when approving fails', async () => {
    postSpy.and.returnValue(throwError(() => ({ error: { detail: 'You cannot approve this user.' } })));
    page().querySelector<HTMLButtonElement>('[aria-label="Approve Dave"]')!.click();
    await settle();
    expect(page().textContent).toContain('You cannot approve this user.');
  });

  it('re-activates without sending a profile, so they keep their own', async () => {
    await choose('Erin', 'Re-activate');
    expect(postSpy).toHaveBeenCalledWith('/users/30/approve', {});
  });

  it('offers each person what can be done to them, and nothing dangerous to yourself', () => {
    expect(itemsFor('Alice')).toEqual(['Edit details', 'Select', 'View as this person', 'Reset password', 'Deactivate', 'Delete']);
    expect(itemsFor('Erin')).toEqual(['Edit details', 'Re-activate', 'Delete']);
    expect(itemsFor('Me')).toEqual(['Edit details']);
    expect(row('Me').querySelector('.profile-sel, input[type=checkbox]')).toBeNull();
  });

  it('deletes only after the question is answered with yes', async () => {
    const ask = spyOn(window, 'confirm').and.returnValue(false);
    await choose('Alice', 'Delete');
    expect(deleteSpy).not.toHaveBeenCalled();
    ask.and.returnValue(true);
    await choose('Alice', 'Delete');
    expect(deleteSpy).toHaveBeenCalledWith('/users/10');
  });

  it('shows a new temporary password until it is dismissed', async () => {
    spyOn(window, 'confirm').and.returnValue(true);
    postSpy.and.returnValue(of({ temp_password: 'temp-123' }));
    await choose('Alice', 'Reset password');
    expect(page().querySelector('.temp code')?.textContent).toBe('temp-123');
  });

  it('saves only what was changed in the panel', async () => {
    page().querySelector<HTMLButtonElement>('[aria-label="Edit Alice"]')!.click();
    await settle();
    const name = page().querySelector<HTMLInputElement>('#person-name')!;
    name.value = 'Alice Tan';
    name.dispatchEvent(new Event('input'));
    await settle();
    page().querySelector<HTMLButtonElement>('[form="person-form"]')!.click();
    await settle();
    expect(patchSpy).toHaveBeenCalledOnceWith('/users/10', { full_name: 'Alice Tan' });
    expect(setUserProfileSpy).not.toHaveBeenCalled();
  });

  it('changes several people one by one, and says who was refused and why', async () => {
    users = [ALICE, { ...ALICE, id: 11, full_name: 'Bob', email: 'bob@example.com' }, ME];
    fixture.destroy();
    await setup();
    spyOn(window, 'confirm').and.returnValue(true);
    postSpy.and.callFake((path: string) => (path.includes('/11/') ? throwError(() => ({ error: { detail: 'Not Bob.' } })) : of({})));

    page().querySelector<HTMLInputElement>('.head input[type=checkbox]')!.click();
    await settle();
    Array.from(page().querySelectorAll<HTMLButtonElement>('.savebar .btn')).find((b) => b.textContent?.trim() === 'Deactivate')!.click();
    await settle();

    expect(postSpy.calls.allArgs().map(([path]) => path)).toEqual(['/users/10/disable', '/users/11/disable']);
    const result = page().querySelector('.result')!.textContent!;
    expect(result).toContain('One person was deactivated.');
    expect(result).toContain('Not Bob.');
    expect(page().querySelector<HTMLInputElement>('[aria-label="Select Bob"]')!.checked).toBeTrue();
    expect(page().querySelector<HTMLInputElement>('[aria-label="Select Alice"]')!.checked).toBeFalse();
  });
});
