import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { of } from 'rxjs';
import {
  AccessModuleDef,
  AccessProfileSummary,
  AppSettings,
  ProfileGrants,
} from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { AccessService } from './access.service';
import { SettingsDraft } from './settings/settings-draft';
import { APP_SETTINGS } from './settings-fixtures';
import { SettingsTabComponent } from './settings-tab.component';
import { SettingsService } from './settings.service';

const MODULES: AccessModuleDef[] = [
  { key: 'home', label: 'Home', scoped: false },
  { key: 'tickets', label: 'Tickets', scoped: false },
  { key: 'ask', label: 'IT help', scoped: false },
  { key: 'tasks', label: 'Tasks', scoped: true },
  { key: 'workload', label: 'Workload', scoped: true },
  { key: 'inventory', label: 'Inventory', scoped: false },
  { key: 'stocktake', label: 'Stocktake', scoped: false },
  { key: 'huddles', label: 'Huddles', scoped: false },
  { key: 'leave', label: 'Leave', scoped: true },
  { key: 'requests', label: 'Requests', scoped: false },
  { key: 'admin', label: 'Admin', scoped: false },
];

const ENGINEER: AccessProfileSummary = { id: 1, name: 'Engineer', user_count: 3, grants: {} as ProfileGrants };
const HEAD: AccessProfileSummary = { id: 2, name: 'Head', user_count: 1, grants: {} as ProfileGrants };

const SETTINGS: AppSettings = { ...APP_SETTINGS, email_domains: ['example.com', 'example.org'] };

describe('SettingsTabComponent', () => {
  let fixture: ComponentFixture<SettingsTabComponent>;
  let patchSpy: jasmine.Spy;
  let refreshSpy: jasmine.Spy;
  let loadProfileSpy: jasmine.Spy;

  async function setup(): Promise<void> {
    fixture = TestBed.createComponent(SettingsTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function flush(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    patchSpy = jasmine.createSpy('patch').and.returnValue(Promise.resolve(SETTINGS));
    loadProfileSpy = jasmine.createSpy('load').and.resolveTo();
    refreshSpy = jasmine.createSpy('refresh').and.returnValue(Promise.resolve());

    await TestBed.configureTestingModule({
      imports: [SettingsTabComponent],
      providers: [
        { provide: AuthService, useValue: { refresh: refreshSpy, user: signal({ id: 1 }) } },
        { provide: ApiService, useValue: { get: () => of({ offered: false, added: false, removed: false, stays: [] }) } },
        {
          provide: OrgProfileService,
          useValue: { load: loadProfileSpy, profile: signal({ has_logo: false, request_audience: 'staff' }), words: signal({}), logoUrl: () => '' },
        },
        {
          provide: SettingsService,
          useValue: {
            load: () => Promise.resolve(SETTINGS),
            patch: patchSpy,
          },
        },
        {
          provide: AccessService,
          useValue: {
            listModules: () => Promise.resolve(MODULES),
            listProfiles: () => Promise.resolve([ENGINEER, HEAD]),
          },
        },
      ],
    }).compileComponents();

    await setup();
  });

  it('renders the loaded settings', () => {
    const domain = fixture.nativeElement.querySelector('.domain-input') as HTMLInputElement;
    const hours = fixture.nativeElement.querySelector('.hours-input') as HTMLInputElement;
    const approval = fixture.nativeElement.querySelector('.approval-chk') as HTMLInputElement;
    expect(domain.value).toBe('example.com, example.org');
    expect(hours.value).toBe('12');
    expect(approval.checked).toBeTrue();
  });

  const type = (selector: string, value: string): void => {
    const input = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const bar = (): HTMLElement | null => fixture.nativeElement.querySelector('.savebar');
  const press = async (selector: string): Promise<void> => {
    (fixture.nativeElement.querySelector(selector) as HTMLButtonElement).click();
    await flush();
  };

  it('has a section for everything in its index', () => {
    const names = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.index button')).map((b) => b.textContent!.trim());
    expect(names).toEqual(['Organisation', 'Calendar', 'Names in the app', 'Ticket system', 'Accounts', 'Modules']);
    for (const id of ['organisation', 'calendar', 'words', 'tickets', 'joining', 'modules']) {
      expect(fixture.nativeElement.querySelector(`#set-${id} h2`)).withContext(id).not.toBeNull();
    }
  });

  it('shows the save bar only while something is changed, and says how much', () => {
    expect(bar()).toBeNull();
    type('#org-org_name', 'Contoso');
    type('#org-incident', 'Faults');
    expect(bar()!.textContent).toContain('2 changes not saved');
    expect(bar()!.textContent).toContain('Organisation name, Name for incidents');
    type('#org-org_name', ' Northwind ');
    expect(bar()!.textContent).toContain('1 change not saved');
    type('#org-incident', 'Incidents');
    expect(bar()).toBeNull();
  });

  it('puts everything back on Discard', async () => {
    type('#org-org_name', 'Contoso');
    type('.domain-input', 'a.example, ');
    await press('.discard');
    expect((fixture.nativeElement.querySelector('#org-org_name') as HTMLInputElement).value).toBe('Northwind');
    expect((fixture.nativeElement.querySelector('.domain-input') as HTMLInputElement).value).toBe('example.com, example.org');
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('sends all changes together, then says so', async () => {
    patchSpy.and.callFake((c: Partial<AppSettings>) => Promise.resolve({ ...SETTINGS, ...c }));
    type('#org-org_name', 'Contoso ');
    type('.hours-input', '8');
    await press('.save');
    expect(patchSpy).toHaveBeenCalledOnceWith({ org_name: 'Contoso', session_hours: 8 });
    expect(bar()!.textContent!.trim()).toBe('Saved');
    expect(loadProfileSpy).toHaveBeenCalledTimes(1);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('says that everybody waits for approval where it cannot be switched off', () => {
    expect(fixture.nativeElement.querySelector('.approval-note')).toBeNull();
    fixture.debugElement.injector.get(SettingsDraft).accept({ ...SETTINGS, approval_optional: false });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.approval-chk')).toBeNull();
    expect(fixture.nativeElement.querySelector('.approval-note').textContent).toContain('always wait for approval');
  });

  it('saves the email domains as a list, which may be empty, and leaves what is typed alone', async () => {
    patchSpy.and.callFake((c: Partial<AppSettings>) => Promise.resolve({ ...SETTINGS, ...c }));
    type('.domain-input', 'example.net,  example.org, ');
    expect((fixture.nativeElement.querySelector('.domain-input') as HTMLInputElement).value).toBe('example.net,  example.org, ');
    await press('.save');
    expect(patchSpy).toHaveBeenCalledWith({ email_domains: ['example.net', 'example.org'] });
    type('.domain-input', '');
    await press('.save');
    expect(patchSpy).toHaveBeenCalledWith({ email_domains: [] });
  });

  it('asks before the browser leaves with something unsaved', () => {
    // not sent to the window: the test runner listens there too
    const leave = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      fixture.componentInstance['beforeUnload'](event);
      return !event.defaultPrevented;
    };
    expect(leave()).toBeTrue();
    type('#org-org_name', 'Contoso');
    expect(leave()).toBeFalse();
  });

  it('never shows a switch for Home or Admin', () => {
    for (const key of ['home', 'admin']) {
      expect(fixture.nativeElement.querySelector(`.module-chk[data-module="${key}"]`)).withContext(key).toBeNull();
    }
    const rows = fixture.nativeElement.querySelectorAll('.module-chk');
    expect(rows.length).toBe(MODULES.length - 2);
  });

  it('blocks an out-of-range session length client-side and never calls the server', async () => {
    type('.hours-input', '200');
    await press('.save');
    expect(patchSpy).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('#set-joining .bad').textContent).toContain('between 1 and 168');
  });

  it('serializes rapid module toggles so neither is dropped', async () => {
    // Fake server that merges each patch onto its last known state, same as the
    // real backend would -- this lets the test tell "read the stale pre-toggle
    // snapshot" apart from "read the previous save's applied result".
    let serverState = SETTINGS;
    patchSpy.and.callFake((changes: Partial<AppSettings>) => {
      serverState = { ...serverState, ...changes };
      return Promise.resolve(serverState);
    });

    const leaveChk = fixture.nativeElement.querySelector(
      '#module-leave',
    ) as HTMLInputElement;
    const ticketsChk = fixture.nativeElement.querySelector(
      '#module-tickets',
    ) as HTMLInputElement;

    // Fire both toggles back-to-back, before either save resolves.
    leaveChk.checked = false;
    leaveChk.dispatchEvent(new Event('change'));
    ticketsChk.checked = false;
    ticketsChk.dispatchEvent(new Event('change'));

    await flush();
    await flush();

    expect(patchSpy.calls.count()).toBe(2);
    const secondBody = patchSpy.calls.argsFor(1)[0] as { modules_off: string[] };
    expect(secondBody.modules_off).toContain('leave');
    expect(secondBody.modules_off).toContain('tickets');
  });

  it('shows why the server refused a field beside it, and keeps the changes', async () => {
    patchSpy.and.returnValue(
      Promise.reject({
        error: { detail: [{ loc: ['body', 'email_domains'], msg: 'Value error, invalid domain', type: 'value_error' }] },
      }),
    );
    type('.domain-input', 'nodot');
    await press('.save');
    expect(patchSpy).toHaveBeenCalledWith({ email_domains: ['nodot'] });
    expect(fixture.nativeElement.querySelector('#set-joining .bad').textContent).toBe('invalid domain');
    expect(bar()!.textContent).toContain('Nothing was saved');
    expect((fixture.nativeElement.querySelector('.domain-input') as HTMLInputElement).value).toBe('nodot');
  });

  it("refreshes the administrator's own access after a module switch saves, so their nav updates", async () => {
    const ticketsChk = fixture.nativeElement.querySelector(
      '#module-tickets',
    ) as HTMLInputElement;
    ticketsChk.checked = false;
    ticketsChk.dispatchEvent(new Event('change'));
    await flush();

    expect(patchSpy).toHaveBeenCalledWith({ modules_off: ['tickets'] });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('does not refresh access when a module switch save fails', async () => {
    patchSpy.and.returnValue(Promise.reject({ error: { detail: 'nope' } }));
    const ticketsChk = fixture.nativeElement.querySelector(
      '#module-tickets',
    ) as HTMLInputElement;
    ticketsChk.checked = false;
    ticketsChk.dispatchEvent(new Event('change'));
    await flush();

    expect(refreshSpy).not.toHaveBeenCalled();
  });

  it('shows nothing about sample data where the organisation has its own', () => {
    expect(fixture.nativeElement.textContent).not.toContain('ample data');
  });
});
