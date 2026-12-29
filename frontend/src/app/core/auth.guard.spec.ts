import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { accessGuard, authGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { OPTIONAL_ASSETS_NAV, OPTIONAL_TEAM_NAV } from '../layout/optional.nav';
import { AccessLevel, ModuleKey, User } from './models';

@Component({ standalone: true, template: '' })
class StubComponent {}

const LEVEL_ORDER: Record<AccessLevel, number> = { hidden: 0, view: 1, edit: 2, manage: 3 };

/** A minimal stand-in for AuthService, backed by per-module level overrides — any module not
 * listed defaults to 'manage' (fully granted). Mirrors real can()'s level-ordering semantics so
 * this exercises the production accessGuard + firstVisiblePath pairing, not a copy of it. */
function authStub(overrides: Partial<Record<ModuleKey, AccessLevel>>): Pick<AuthService, 'can' | 'token' | 'user'> {
  return {
    token: 'tok',
    user: signal({} as User),
    can: (module: ModuleKey, level: AccessLevel = 'view') =>
      LEVEL_ORDER[overrides[module] ?? 'manage'] >= LEVEL_ORDER[level],
  };
}

const ALL_HIDDEN: Partial<Record<ModuleKey, AccessLevel>> = {
  home: 'hidden', tickets: 'hidden', ask: 'hidden', tasks: 'hidden', workload: 'hidden',
  inventory: 'hidden', stocktake: 'hidden',
  ...Object.fromEntries([...OPTIONAL_ASSETS_NAV, ...OPTIONAL_TEAM_NAV].map((item) => [item.module, 'hidden'])),
  huddles: 'hidden', leave: 'hidden', requests: 'hidden', admin: 'hidden',
};

describe('accessGuard redirect-loop fix', () => {
  let harness: RouterTestingHarness;

  async function setup(overrides: Partial<Record<ModuleKey, AccessLevel>>): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: StubComponent,
            canActivate: [authGuard],
            children: [
              { path: 'dashboard', canActivate: [accessGuard('home')], component: StubComponent },
              { path: 'tickets', canActivate: [accessGuard('tickets')], component: StubComponent },
              { path: 'leave', canActivate: [accessGuard('leave')], component: StubComponent },
              { path: 'admin', canActivate: [accessGuard('admin', 'manage')], component: StubComponent },
              { path: 'no-access', component: StubComponent },
            ],
          },
        ]),
        { provide: AuthService, useValue: authStub(overrides) },
      ],
    });
    harness = await RouterTestingHarness.create();
  }

  it('redirects a denied /dashboard to the first destination the user can view, without looping', async () => {
    await setup({ home: 'hidden' }); // home hidden, everything else (incl. tickets) granted
    await harness.navigateByUrl('/dashboard');
    const url = TestBed.inject(Router).url;
    expect(url).not.toBe('/dashboard'); // the old bug: redirectTo /dashboard, itself denied, forever
    expect(url).toBe('/tickets'); // first NAV_ITEMS entry after Home that's granted
  });

  it('sends a user with no visible module anywhere to /no-access, without looping', async () => {
    await setup(ALL_HIDDEN);
    await harness.navigateByUrl('/dashboard');
    expect(TestBed.inject(Router).url).toBe('/no-access');
  });

  it('sends a user whose only visible module is admin at view (not manage) to /no-access, without looping', async () => {
    // /admin requires admin:manage; a view-only grant must not be mistaken for "visible" by
    // firstVisiblePath, or the guard's fallback would repeatedly pick /admin, get denied by the
    // route's own accessGuard, and bounce right back.
    await setup({ ...ALL_HIDDEN, admin: 'view' });
    await harness.navigateByUrl('/dashboard');
    expect(TestBed.inject(Router).url).toBe('/no-access');
  });

  it('leaves a granted /dashboard alone', async () => {
    await setup({});
    await harness.navigateByUrl('/dashboard');
    expect(TestBed.inject(Router).url).toBe('/dashboard');
  });
});
