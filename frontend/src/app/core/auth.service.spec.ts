import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';
import { AccessMap, User } from './models';

const USER_KEY = 'svcland_user';
const TOKEN_KEY = 'svcland_token';
const OWN_USER_KEY = 'svcland_user_own';
const OWN_TOKEN_KEY = 'svcland_token_own';

function userWith(access: AccessMap): User {
  return {
    id: 1,
    email: 'eng@example.com',
    full_name: 'Eng',
    role: 'engineer',
    title: '',
    status: 'active',
    access,
  };
}

describe('AuthService', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(OWN_USER_KEY);
    localStorage.removeItem(OWN_TOKEN_KEY);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(OWN_USER_KEY);
    localStorage.removeItem(OWN_TOKEN_KEY);
  });

  describe('can', () => {
    it('respects level ordering: a lower-than-required grant is refused, an equal or higher one passes', () => {
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ tasks: { level: 'edit', scope: 'everyone' } }));

      expect(auth.can('tasks', 'view')).toBe(true);
      expect(auth.can('tasks', 'edit')).toBe(true);
      expect(auth.can('tasks', 'manage')).toBe(false);
    });

    it('defaults to the "view" level when none is given', () => {
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ ask: { level: 'view', scope: null } }));
      expect(auth.can('ask')).toBe(true);
    });

    it('denies a hidden module', () => {
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ stocktake: { level: 'hidden', scope: null } }));
      expect(auth.can('stocktake', 'view')).toBe(false);
    });

    it('denies when the user has no access map at all (never treat missing as allowed)', () => {
      const auth = TestBed.inject(AuthService);
      auth.user.set({ ...userWith({}), access: undefined });
      expect(auth.can('tasks', 'view')).toBe(false);
    });

    it('denies when signed out', () => {
      const auth = TestBed.inject(AuthService);
      auth.user.set(null);
      expect(auth.can('tasks', 'view')).toBe(false);
    });
  });

  describe('refresh', () => {
    it('re-fetches /users/me and replaces the signed-in user', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ stocktake: { level: 'edit', scope: null } }));

      const pending = auth.refresh();
      httpMock
        .expectOne('/api/users/me')
        .flush({ success: true, error: null, data: userWith({ stocktake: { level: 'hidden', scope: null } }) });
      await pending;

      expect(auth.can('stocktake', 'view')).toBe(false);
      expect(JSON.parse(localStorage.getItem(USER_KEY) ?? 'null').access.stocktake.level).toBe('hidden');
    });

    it('is a no-op when there is no token (never signed in)', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.refresh();
      httpMock.expectNone('/api/users/me');
    });

    it('runs on window focus', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ admin: { level: 'manage', scope: null } }));

      window.dispatchEvent(new Event('focus'));
      httpMock
        .expectOne('/api/users/me')
        .flush({ success: true, error: null, data: userWith({ admin: { level: 'hidden', scope: null } }) });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(auth.can('admin', 'view')).toBe(false);
    });

    it('does not restore the user if the session was logged out while the request was in flight', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ admin: { level: 'manage', scope: null } }));

      const pending = auth.refresh();
      auth.clearSession(); // logout() happens mid-flight
      httpMock
        .expectOne('/api/users/me')
        .flush({ success: true, error: null, data: userWith({ admin: { level: 'manage', scope: null } }) });
      await pending;

      expect(auth.user()).toBeNull();
      expect(localStorage.getItem(USER_KEY)).toBeNull();
    });

    it('does not overwrite a fresher session with a stale response if the user logged out and back in (as someone else) while the request was in flight', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ admin: { level: 'manage', scope: null } }));

      const pending = auth.refresh();
      // logout, then sign back in with a different account/token, before the first request resolves
      auth.clearSession();
      localStorage.setItem(TOKEN_KEY, 'tok2');
      const freshUser = userWith({ admin: { level: 'hidden', scope: null } });
      auth.user.set(freshUser);

      httpMock
        .expectOne('/api/users/me')
        .flush({ success: true, error: null, data: userWith({ admin: { level: 'manage', scope: null } }) });
      await pending;

      expect(auth.user()).toEqual(freshUser);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('tok2');
    });

    it('clears the session and routes to /login on a 401', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ admin: { level: 'manage', scope: null } }));
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate');

      const pending = auth.refresh();
      httpMock.expectOne('/api/users/me').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      await pending;

      expect(auth.user()).toBeNull();
      expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
      expect(navigate).toHaveBeenCalledWith(['/login']);
    });

    it('keeps the session on a non-401 failure, for the next focus to retry', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const auth = TestBed.inject(AuthService);
      auth.user.set(userWith({ admin: { level: 'manage', scope: null } }));

      const pending = auth.refresh();
      httpMock.expectOne('/api/users/me').flush('Boom', { status: 500, statusText: 'Server Error' });
      await pending;

      expect(auth.user()).not.toBeNull();
      expect(localStorage.getItem(TOKEN_KEY)).toBe('tok');
    });

    it('on a 401 during a "View as" session, restores the administrator session instead of logging out', async () => {
      localStorage.setItem(TOKEN_KEY, 'viewas-tok');
      localStorage.setItem(OWN_TOKEN_KEY, 'own-tok');
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(OWN_USER_KEY, JSON.stringify(head));
      const auth = TestBed.inject(AuthService);
      auth.viewingAs.set(true);
      auth.user.set(userWith({ admin: { level: 'hidden', scope: null } }));
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate');

      const pending = auth.refresh();
      httpMock.expectOne('/api/users/me').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      await pending;

      expect(auth.viewingAs()).toBeFalse();
      expect(auth.user()).toEqual(head);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('own-tok');
      expect(localStorage.getItem(OWN_TOKEN_KEY)).toBeNull();
      expect(localStorage.getItem(OWN_USER_KEY)).toBeNull();
      expect(navigate).toHaveBeenCalledWith(['/admin'], { queryParams: { tab: 'access' } });

      // The session end is audited too, on the administrator's own (just-restored) token.
      const auditReq = httpMock.expectOne('/api/access/view-as/end');
      expect(auditReq.request.headers.get('Authorization')).toBe('Bearer own-tok');
      expect(auditReq.request.body).toEqual({ target_id: 1 });
      auditReq.flush({ success: true, error: null, data: null });
      httpMock.expectOne('/api/users/me').flush({ success: true, error: null, data: head });
    });

    it('two concurrent 401s during a "View as" session restore the administrator once and do not log out', async () => {
      localStorage.setItem(TOKEN_KEY, 'viewas-tok');
      localStorage.setItem(OWN_TOKEN_KEY, 'own-tok');
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(OWN_USER_KEY, JSON.stringify(head));
      const auth = TestBed.inject(AuthService);
      auth.viewingAs.set(true);
      auth.user.set(userWith({ admin: { level: 'hidden', scope: null } }));
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate');
      const api = TestBed.inject(ApiService);

      // Two requests dispatched on the same (soon-to-expire) view-as token, both racing to a 401.
      const p1 = firstValueFrom(api.get('/a')).catch(() => undefined);
      const p2 = firstValueFrom(api.get('/b')).catch(() => undefined);

      const first = httpMock.expectOne('/api/a');
      const second = httpMock.expectOne('/api/b');
      // Flushed in the same tick: by the time the second settles, the interceptor's guard
      // must see the token has already changed (restored to the administrator's) and skip re-running
      // handleSessionExpired() -- otherwise it would undo the just-restored administrator's session.
      first.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      second.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      await Promise.all([p1, p2]);

      expect(auth.viewingAs()).toBeFalse();
      expect(auth.user()).toEqual(head);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('own-tok');
      expect(navigate).toHaveBeenCalledWith(['/admin'], { queryParams: { tab: 'access' } });
      expect(navigate).not.toHaveBeenCalledWith(['/login']);

      const auditReq = httpMock.expectOne('/api/access/view-as/end');
      auditReq.flush({ success: true, error: null, data: null });
      httpMock.expectOne('/api/users/me').flush({ success: true, error: null, data: head });
    });
  });

  describe('changePassword', () => {
    const typed = { current: 'k', next: 'a' };

    it('keeps this browser signed in with the new token', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const done = TestBed.inject(AuthService).changePassword(typed.current, typed.next);
      const req = httpMock.expectOne('/api/users/me/change-password');
      expect(req.request.body).toEqual({ current_password: typed.current, new_password: typed.next });
      req.flush({ success: true, data: { access_token: 'va-tok' }, error: null });
      await done;
      expect(localStorage.getItem(TOKEN_KEY)).toBe('va-tok');
    });

    it('does not sign back in somebody who signed out meanwhile', async () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      const done = TestBed.inject(AuthService).changePassword(typed.current, typed.next);
      localStorage.removeItem(TOKEN_KEY);
      httpMock
        .expectOne('/api/users/me/change-password')
        .flush({ success: true, data: { access_token: 'va-tok' }, error: null });
      await done;
      expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    });
  });

  describe('startViewAs', () => {
    it('stashes the administrator token/user and swaps in the target', async () => {
      localStorage.setItem(TOKEN_KEY, 'own-tok');
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(USER_KEY, JSON.stringify(head));
      const auth = TestBed.inject(AuthService);
      auth.user.set(head);

      const target = { ...userWith({ tasks: { level: 'edit', scope: 'everyone' } }), id: 7, full_name: 'Target Person' };
      const pending = auth.startViewAs(7);
      httpMock
        .expectOne('/api/access/view-as/7')
        .flush({ success: true, error: null, data: { access_token: 'va-tok', user: target } });
      await pending;

      expect(auth.viewingAs()).toBeTrue();
      expect(auth.user()).toEqual(target);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('va-tok');
      expect(JSON.parse(localStorage.getItem(USER_KEY) ?? 'null').id).toBe(7);
      expect(localStorage.getItem(OWN_TOKEN_KEY)).toBe('own-tok');
      expect(JSON.parse(localStorage.getItem(OWN_USER_KEY) ?? 'null')).toEqual(head);
    });

    it('is a no-op when not signed in', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.startViewAs(7);
      httpMock.expectNone('/api/access/view-as/7');
      expect(auth.viewingAs()).toBeFalse();
    });
  });

  describe('endViewAs', () => {
    it('restores the administrator token and user, audits with the administrator token, and navigates to admin access', async () => {
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(OWN_TOKEN_KEY, 'own-tok');
      localStorage.setItem(OWN_USER_KEY, JSON.stringify(head));
      localStorage.setItem(TOKEN_KEY, 'va-tok');
      const target = { ...head, id: 7, full_name: 'Target Person' };
      localStorage.setItem(USER_KEY, JSON.stringify(target));
      const auth = TestBed.inject(AuthService);
      auth.viewingAs.set(true);
      auth.user.set(target);
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate');

      const pending = auth.endViewAs();
      const me = httpMock.expectOne('/api/users/me');
      expect(me.request.headers.get('Authorization')).toBe('Bearer own-tok');
      const current: User = { ...head, full_name: 'Renamed Head' }; // the stashed copy may be old
      me.flush({ success: true, error: null, data: current });
      const req = httpMock.expectOne('/api/access/view-as/end');
      expect(req.request.headers.get('Authorization')).toBe('Bearer own-tok');
      expect(req.request.body).toEqual({ target_id: 7 });
      req.flush({ success: true, error: null, data: null });
      await pending;

      expect(auth.viewingAs()).toBeFalse();
      expect(auth.user()).toEqual(current);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('own-tok');
      expect(localStorage.getItem(OWN_TOKEN_KEY)).toBeNull();
      expect(localStorage.getItem(OWN_USER_KEY)).toBeNull();
      expect(navigate).toHaveBeenCalledWith(['/admin'], { queryParams: { tab: 'access' } });
    });

    it('restores the session even if the audit call fails', async () => {
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(OWN_TOKEN_KEY, 'own-tok');
      localStorage.setItem(OWN_USER_KEY, JSON.stringify(head));
      localStorage.setItem(TOKEN_KEY, 'va-tok');
      const target = { ...head, id: 7, full_name: 'Target Person' };
      const auth = TestBed.inject(AuthService);
      auth.viewingAs.set(true);
      auth.user.set(target);

      const pending = auth.endViewAs();
      const me = httpMock.expectOne('/api/users/me');
      expect(me.request.headers.get('Authorization')).toBe('Bearer own-tok');
      const current: User = { ...head, full_name: 'Renamed Head' }; // the stashed copy may be old
      me.flush({ success: true, error: null, data: current });
      httpMock.expectOne('/api/access/view-as/end').flush('Boom', { status: 500, statusText: 'Server Error' });
      await pending;

      expect(auth.user()).toEqual(current);
      expect(localStorage.getItem(TOKEN_KEY)).toBe('own-tok');
    });

    it('is a no-op when there is no stashed administrator session', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.endViewAs();
      httpMock.expectNone('/api/access/view-as/end');
    });
  });

  describe('another tab changing the session', () => {
    function otherTabWrites(key: string, value: string | null): void {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      // A real `storage` event only fires in *other* tabs; dispatch it by hand here.
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
    }

    it('picks up a "View as" session started in another tab, banner included', () => {
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(TOKEN_KEY, 'own-tok');
      localStorage.setItem(USER_KEY, JSON.stringify(head));
      const auth = TestBed.inject(AuthService);
      expect(auth.viewingAs()).toBeFalse();

      const target = { ...userWith({ tasks: { level: 'view', scope: 'own' } }), id: 7, full_name: 'Target' };
      otherTabWrites(OWN_TOKEN_KEY, 'own-tok');
      otherTabWrites(OWN_USER_KEY, JSON.stringify(head));
      otherTabWrites(TOKEN_KEY, 'va-tok');
      otherTabWrites(USER_KEY, JSON.stringify(target));

      expect(auth.viewingAs()).toBeTrue();
      expect(auth.user()?.full_name).toBe('Target');
      expect(auth.token).toBe('va-tok');
    });

    it('drops the banner when the other tab ends the "View as" session', () => {
      const head = userWith({ admin: { level: 'manage', scope: null } });
      localStorage.setItem(OWN_TOKEN_KEY, 'own-tok');
      localStorage.setItem(OWN_USER_KEY, JSON.stringify(head));
      localStorage.setItem(TOKEN_KEY, 'va-tok');
      localStorage.setItem(USER_KEY, JSON.stringify({ ...head, id: 7, full_name: 'Target' }));
      const auth = TestBed.inject(AuthService);
      expect(auth.viewingAs()).toBeTrue();

      otherTabWrites(TOKEN_KEY, 'own-tok');
      otherTabWrites(USER_KEY, JSON.stringify(head));
      otherTabWrites(OWN_TOKEN_KEY, null);
      otherTabWrites(OWN_USER_KEY, null);

      expect(auth.viewingAs()).toBeFalse();
      expect(auth.user()?.full_name).toBe('Eng');
    });

    it('signs this tab out when the other tab signs out', () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      localStorage.setItem(USER_KEY, JSON.stringify(userWith({})));
      const auth = TestBed.inject(AuthService);

      otherTabWrites(TOKEN_KEY, null);
      otherTabWrites(USER_KEY, null);

      expect(auth.user()).toBeNull();
    });

    it('ignores keys it does not own', () => {
      localStorage.setItem(TOKEN_KEY, 'tok');
      localStorage.setItem(USER_KEY, JSON.stringify(userWith({})));
      const auth = TestBed.inject(AuthService);
      const before = auth.user();

      otherTabWrites('svcland_homeMode', 'glance');

      expect(auth.user()).toBe(before);
      localStorage.removeItem('svcland_homeMode');
    });
  });
});
