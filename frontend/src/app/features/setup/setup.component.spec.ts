import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { AppComponent } from '../../app.component';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AccessModuleDef } from '../../core/models';
import { OrgProfile, OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { setupFirstGuard, setupNeededGuard } from '../../core/setup.guard';
import { AccessService } from '../admin/access.service';
import { APP_SETTINGS } from '../admin/settings-fixtures';
import { SettingsService } from '../admin/settings.service';
import { SetupComponent } from './setup.component';

const PASSWORD = 'correct-horse-battery';
const MODULES: AccessModuleDef[] = [
  { key: 'home', label: 'Home', scoped: false }, { key: 'leave', label: 'Leave', scoped: true },
  { key: 'admin', label: 'Admin', scoped: false },
];

describe('SetupComponent', () => {
  let fixture: ComponentFixture<SetupComponent>;
  let el: HTMLElement;
  let setUp: jasmine.Spy;
  let replaceLogo: jasmine.Spy;
  let go: jasmine.Spy;

  beforeEach(async () => {
    setUp = jasmine.createSpy('setUp').and.resolveTo();
    replaceLogo = jasmine.createSpy('replaceLogo').and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { setUp, refresh: () => Promise.resolve() } },
        {
          provide: OrgProfileService,
          useValue: { profile: signal({ name: 'Your organisation', short_name: 'IT', has_logo: false }), load: () => Promise.resolve(), replaceLogo, logoUrl: () => '' },
        },
        {
          provide: ReferenceService,
          useValue: { load: () => Promise.resolve(), loaded: signal(true), failed: signal(false), networks: signal([]), sites: signal([]), categories: signal([]) },
        },
        { provide: SettingsService, useValue: { load: () => Promise.resolve(APP_SETTINGS) } },
        { provide: AccessService, useValue: { listModules: () => Promise.resolve(MODULES) } },
        { provide: ApiService, useValue: { get: () => of({ offered: true, added: false, removed: false, stays: [] }) } },
      ],
    });
    go = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(SetupComponent);
    el = fixture.nativeElement;
    await settle();
  });

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  function type(id: string, value: string): void {
    const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  async function press(label: string): Promise<void> {
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === label);
    expect(button).withContext(label).toBeDefined();
    button?.click();
    await settle();
  }
  async function administrator(changes: Record<string, string> = {}): Promise<void> {
    const typed = { code: 'ACDEFGHJKMNP', name: 'Robin Example', email: 'robin@example.com', password: PASSWORD, again: PASSWORD, ...changes };
    for (const [id, value] of Object.entries(typed)) type(id, value);
    await press('Continue');
  }
  async function organisation(): Promise<void> {
    type('org', 'Northwind');
    await press('Continue');
  }
  const title = (): string => el.querySelector('h2')!.textContent!;
  const alert = (): string | undefined => el.querySelector('[role=alert]')?.textContent?.trim();

  it('checks the first step before it goes on', async () => {
    await administrator({ password: 'short', again: 'short' });
    expect(alert()).toContain('at least 10');
    await administrator({ again: 'another-password' });
    expect(alert()).toBe('The two passwords are not the same.');
    expect(title()).toBe('Administrator');
    await administrator();
    expect([title(), alert()]).toEqual(['Organisation', undefined]);
    expect(setUp).not.toHaveBeenCalled();
  });

  it("sends both steps together, with this browser's time zone", async () => {
    await administrator();
    await organisation();
    expect(setUp).toHaveBeenCalledOnceWith({
      code: 'ACDEFGHJKMNP', full_name: 'Robin Example', email: 'robin@example.com', password: PASSWORD,
      org_name: 'Northwind', short_name: 'IT', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(title()).toBe('Networks');
    expect(document.activeElement?.textContent).toContain('Step 3 of 6');
  });

  it('goes back to the code when the server refuses it, and keeps the rest', async () => {
    setUp.and.rejectWith(new HttpErrorResponse({ status: 403, error: { detail: 'Wrong code.' } }));
    await administrator();
    await organisation();
    expect([title(), alert()]).toEqual(['Administrator', 'Wrong code.']);
    expect(el.querySelector<HTMLInputElement>('#email')!.value).toBe('robin@example.com');
  });

  it('goes to sign-in when somebody else was first', async () => {
    setUp.and.rejectWith(new HttpErrorResponse({ status: 409, error: { detail: 'Already.' } }));
    await administrator();
    await organisation();
    expect(go).toHaveBeenCalledWith('/login');
  });

  it('goes on without a logo that is refused, and says so', async () => {
    replaceLogo.and.rejectWith({ error: { detail: 'Use a PNG, JPEG or WebP image' } });
    await administrator();
    (fixture.componentInstance as unknown as { logo: { set(f: File): void } }).logo.set(new File(['x'], 'logo.txt'));
    await organisation();
    expect(title()).toBe('Networks');
    expect(alert()).toBe('The logo was not saved. Use a PNG, JPEG or WebP image. Add it in Admin, Settings.');
  });

  it("shows Admin's own cards for the rest, and every one can be passed over", async () => {
    await administrator();
    await organisation();
    const seen = [title()];
    for (let i = 0; i < 3; i++) {
      await press('Continue');
      seen.push(title());
    }
    expect(seen).toEqual(['Networks', 'Sites', 'Modules', 'Sample data']);
    await press('Back');
    expect(Array.from(el.querySelectorAll('.module-chk')).map((m) => m.textContent!.trim())).toEqual(['Leave']);
    await press('Continue');
    await press('Open SVCLand');
    expect(go).toHaveBeenCalledWith('/');
  });

  it('can be left once the administrator exists', async () => {
    expect(el.textContent).not.toContain('Do the rest later');
    await administrator();
    await organisation();
    await press('Do the rest later in Admin');
    expect(go).toHaveBeenCalledWith('/');
  });
});

@Component({ standalone: true, template: '' })
class PageComponent {}

describe('Leading to setup', () => {
  const profile = signal({ setup_needed: true } as OrgProfile);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', component: PageComponent, canActivate: [setupFirstGuard] },
          { path: 'setup', component: PageComponent, canActivate: [setupNeededGuard] },
          { path: '', component: PageComponent },
        ]),
        { provide: OrgProfileService, useValue: { profile } },
      ],
    });
  });

  it('sends the signed-out pages to setup while it is needed, and setup away once it is not', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    profile.set({ setup_needed: true } as OrgProfile);
    await harness.navigateByUrl('/login');
    expect(router.url).toBe('/setup');
    profile.set({ setup_needed: false } as OrgProfile);
    await harness.navigateByUrl('/login');
    expect(router.url).toBe('/login');
    await harness.navigateByUrl('/setup');
    expect(router.url).toBe('/');
  });

  it('goes there from any page when the server says so late', async () => {
    profile.set({ setup_needed: false } as OrgProfile);
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    await router.navigateByUrl('/login');
    expect(router.url).toBe('/login');
    profile.set({ setup_needed: true } as OrgProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(router.url).toBe('/setup');
  });
});
