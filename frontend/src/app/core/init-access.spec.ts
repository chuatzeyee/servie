import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { NEUTRAL_WORDS } from './org-profile.service';
import { ACCESS_INIT_TIMEOUT_MS, initAccess } from './init-access';

type FakeAuth = Pick<AuthService, 'token' | 'user' | 'refresh'>;

function fakeAuth(opts: { token: string | null; hasAccess: boolean; hasWords?: boolean; hasSystem?: boolean; refresh: () => Promise<void> }): FakeAuth {
  const user = opts.hasAccess
    ? {
        access: { home: { level: 'view', scope: null } },
        words: opts.hasWords === false ? undefined : NEUTRAL_WORDS,
        ticket_system: opts.hasSystem === false ? undefined : { name: '', url: '', direct_upload: false },
      }
    : { access: undefined };
  return {
    token: opts.token,
    user: (() => user) as unknown as AuthService['user'],
    refresh: jasmine.createSpy('refresh').and.callFake(opts.refresh),
  };
}

describe('initAccess (app initializer)', () => {
  it('does nothing when signed out', async () => {
    const auth = fakeAuth({ token: null, hasAccess: false, refresh: () => Promise.resolve() });
    await initAccess(auth as AuthService)();
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('waits for the refresh when there is no access map yet', fakeAsync(() => {
    let finish!: () => void;
    const auth = fakeAuth({ token: 'tok', hasAccess: false, refresh: () => new Promise<void>((r) => (finish = r)) });
    let done = false;
    initAccess(auth as AuthService)().then(() => (done = true));
    flushMicrotasks();
    expect(done).toBeFalse();
    finish();
    flushMicrotasks();
    expect(done).toBeTrue();
  }));

  for (const [lacking, stored] of [
    ["the organisation's words", { hasWords: false }],
    ['the ticket system', { hasSystem: false }],
  ] as const) {
    it(`waits too for a user stored without ${lacking}, so nothing of another organisation shows first`, fakeAsync(() => {
      let finish!: () => void;
      const auth = fakeAuth({ token: 'tok', hasAccess: true, ...stored, refresh: () => new Promise<void>((r) => (finish = r)) });
      let done = false;
      initAccess(auth as AuthService)().then(() => (done = true));
      flushMicrotasks();
      expect(done).toBeFalse();
      finish();
      flushMicrotasks();
      expect(done).toBeTrue();
    }));
  }

  it('gives up waiting after the timeout, so a hung /users/me never leaves a blank page', fakeAsync(() => {
    const auth = fakeAuth({ token: 'tok', hasAccess: false, refresh: () => new Promise<void>(() => undefined) });
    let done = false;
    initAccess(auth as AuthService)().then(() => (done = true));
    tick(ACCESS_INIT_TIMEOUT_MS - 1);
    expect(done).toBeFalse();
    tick(1);
    expect(done).toBeTrue();
  }));

  it('starts with the stored access map and refreshes it in the background', fakeAsync(() => {
    const auth = fakeAuth({ token: 'tok', hasAccess: true, refresh: () => new Promise<void>(() => undefined) });
    let done = false;
    initAccess(auth as AuthService)().then(() => (done = true));
    flushMicrotasks();
    expect(done).toBeTrue();
    expect(auth.refresh).toHaveBeenCalledTimes(1);
  }));
});
