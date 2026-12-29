import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { filter, fromEvent, firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { AccessLevel, ModuleKey, User } from './models';

const TOKEN_KEY = 'svcland_token';
const USER_KEY = 'svcland_user';
/** Stashed here for the duration of a "View as" session: the administrator's own token/user,
 * swapped back in by restoreOwnSession() on Exit or on the view-as token expiring. */
const OWN_TOKEN_KEY = 'svcland_token_own';
const OWN_USER_KEY = 'svcland_user_own';
/** The keys that make up the signed-in session, in every tab of this browser. */
const SESSION_KEYS: ReadonlySet<string> = new Set([TOKEN_KEY, USER_KEY, OWN_TOKEN_KEY, OWN_USER_KEY]);

const LEVEL_ORDER: Record<AccessLevel, number> = { hidden: 0, view: 1, edit: 2, manage: 3 };

interface Session {
  access_token: string;
  user: User;
}

/** `POST /api/setup` */
export interface SetupBody {
  code: string;
  full_name: string;
  email: string;
  password: string;
  org_name: string;
  short_name: string;
  timezone: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);

  readonly user = signal<User | null>(this.restoreUser());
  /** True while the signed-in session is a "View as" session (the administrator's own token/user
   * are stashed under the `_own` keys) -- including right after a reload, since the
   * stash is what survives it. */
  readonly viewingAs = signal<boolean>(localStorage.getItem(OWN_TOKEN_KEY) !== null);

  constructor() {
    // A profile or override change takes effect next time the tab regains focus, without
    // forcing a full sign-out.
    fromEvent(window, 'focus')
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
    // Another tab signed in or out, or started or ended "View as": this tab shares its storage (and so
    // its token), so follow it -- never keep sending a view-as token without the banner, or vice versa.
    // `key === null` is a localStorage.clear().
    fromEvent<StorageEvent>(window, 'storage')
      .pipe(
        filter((e) => e.key === null || SESSION_KEYS.has(e.key)),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.reloadFromStorage());
  }

  /** Re-reads the session from storage, as written by another tab. */
  private reloadFromStorage(): void {
    this.user.set(this.token ? this.restoreUser() : null);
    this.viewingAs.set(localStorage.getItem(OWN_TOKEN_KEY) !== null);
  }

  get token(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  /** Whether the signed-in user has at least `level` on `module`. A user with no access map
   * (restored from storage before one existed, or not yet refreshed) is always denied — never
   * treat missing access as allowed. */
  can(module: ModuleKey, level: AccessLevel = 'view'): boolean {
    const grant = this.user()?.access?.[module];
    if (!grant) return false;
    return LEVEL_ORDER[grant.level] >= LEVEL_ORDER[level];
  }

  private restoreUser(): User | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  }

  async login(email: string, password: string): Promise<void> {
    this.start(await firstValueFrom(this.api.post<Session>('/auth/login', { email, password })));
  }

  /** Makes the first administrator of a new installation, who is then signed in. */
  async setUp(body: SetupBody): Promise<void> {
    this.start(await firstValueFrom(this.api.post<Session>('/setup', body)));
  }

  private start(session: Session): void {
    localStorage.setItem(TOKEN_KEY, session.access_token);
    localStorage.setItem(USER_KEY, JSON.stringify(session.user));
    this.user.set(session.user);
  }

  async register(body: {
    email: string;
    password: string;
    full_name: string;
    title: string;
  }): Promise<User> {
    return firstValueFrom(this.api.post<User>('/auth/register', body));
  }

  /** Changes the signed-in user's password. That ends their sign-ins everywhere, so the server
   * returns a new token for this browser. */
  async changePassword(current: string, next: string): Promise<void> {
    const requestedToken = this.token;
    const session = await firstValueFrom(
      this.api.post<{ access_token: string }>('/users/me/change-password', {
        current_password: current,
        new_password: next,
      }),
    );
    // as in refresh(): never over a sign-out or another sign-in made while this was in flight
    if (this.token === requestedToken) localStorage.setItem(TOKEN_KEY, session.access_token);
  }

  /** Re-reads the signed-in user (and their access map) from the server. */
  async refresh(): Promise<void> {
    const requestedToken = this.token;
    if (!requestedToken) return;
    try {
      const user = await firstValueFrom(this.api.get<User>('/users/me'));
      // Compare against the token captured before the request, not just truthiness: a logout
      // (token gone) or a logout+login (a different token now current) while this was in flight
      // must not let a stale response overwrite whatever session is actually signed in now.
      if (this.token !== requestedToken) return;
      localStorage.setItem(USER_KEY, JSON.stringify(user));
      this.user.set(user);
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401) {
        // The interceptor already restored the administrator's session or logged out; don't do it again.
        return;
      }
      // Any other failure is transient; keep the current session and let the next focus retry.
    }
  }

  /** Starts a read-only "View as" session on `userId`: stashes the administrator's own
   * token/user under the `_own` keys, then swaps in the target's. No-op if not
   * currently signed in (nothing to view as from). */
  async startViewAs(userId: number): Promise<void> {
    const ownToken = this.token;
    const ownUser = this.user();
    if (!ownToken || !ownUser) return;
    const data = await firstValueFrom(
      this.api.post<{ access_token: string; user: User }>(`/access/view-as/${userId}`),
    );
    localStorage.setItem(OWN_TOKEN_KEY, ownToken);
    localStorage.setItem(OWN_USER_KEY, JSON.stringify(ownUser));
    localStorage.setItem(TOKEN_KEY, data.access_token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    this.user.set(data.user);
    this.viewingAs.set(true);
  }

  /** Ends a "View as" session from the banner's Exit: restores the administrator's own
   * session first (so the audit call goes out on the administrator's own token -- a view-as
   * token would be refused anyway, since this is a write), then audits, then
   * navigates. */
  async endViewAs(): Promise<void> {
    const targetId = this.user()?.id;
    if (!this.restoreOwnSession()) return;
    void this.refresh(); // the stashed user may be from before a change, or an update of the app
    if (targetId != null) await this.auditViewAsEnd(targetId);
    this.router.navigate(['/admin'], { queryParams: { tab: 'access' } });
  }

  /** Best-effort audit for ending a "View as" session on `targetId`: call this only
   * once the administrator's own token is back in place (restoreOwnSession() already ran),
   * since the audit call needs to go out on it. Failures are swallowed -- the administrator's
   * own session is already restored either way, there is nothing left to recover. */
  private async auditViewAsEnd(targetId: number): Promise<void> {
    try {
      await firstValueFrom(this.api.post('/access/view-as/end', { target_id: targetId }));
    } catch {
      // Best-effort audit call.
    }
  }

  /** Restores the stashed administrator's token/user and clears the `_own` keys. Returns false
   * (no-op) if there is no stashed administrator's session to restore. */
  private restoreOwnSession(): boolean {
    const ownToken = localStorage.getItem(OWN_TOKEN_KEY);
    const ownUserRaw = localStorage.getItem(OWN_USER_KEY);
    if (!ownToken || !ownUserRaw) return false;
    let ownUser: User;
    try {
      ownUser = JSON.parse(ownUserRaw) as User;
    } catch {
      // Corrupted stash: nothing sane to restore, so fall through to a full logout.
      localStorage.removeItem(OWN_TOKEN_KEY);
      localStorage.removeItem(OWN_USER_KEY);
      return false;
    }
    localStorage.setItem(TOKEN_KEY, ownToken);
    localStorage.setItem(USER_KEY, ownUserRaw);
    localStorage.removeItem(OWN_TOKEN_KEY);
    localStorage.removeItem(OWN_USER_KEY);
    this.user.set(ownUser);
    this.viewingAs.set(false);
    return true;
  }

  /** Called by the interceptor when an authenticated request comes back 401: a "View
   * as" token can expire mid-session, so if the administrator's own session is still stashed,
   * land back on it silently instead of signing out entirely -- auditing the end of
   * the session (best-effort, not awaited: this runs from a background request
   * failure, nothing should block on it) once the administrator's token is back in place.
   * refresh()'s own 401 handling is a no-op by design -- the interceptor has already
   * run by the time its catch block sees the error. An explicit logout() (the "Sign
   * out" menu item) always fully signs out. */
  handleSessionExpired(): void {
    const targetId = this.user()?.id;
    if (this.restoreOwnSession()) {
      void this.refresh();
      if (targetId != null) void this.auditViewAsEnd(targetId);
      this.router.navigate(['/admin'], { queryParams: { tab: 'access' } });
      return;
    }
    this.logout();
  }

  clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(OWN_TOKEN_KEY);
    localStorage.removeItem(OWN_USER_KEY);
    this.user.set(null);
    this.viewingAs.set(false);
  }

  /** Always a full, intentional sign-out -- even mid-"View as" (the "Sign out" menu
   * item must never silently just land the administrator back on their own session). If a
   * "View as" session is active, audits its end first: restores the administrator's own token
   * (so the audit call goes out on it, before clearSession() below removes it) and
   * fires the best-effort audit, then clears everything and goes to /login. */
  logout(): void {
    const wasViewingAs = this.viewingAs();
    const targetId = wasViewingAs ? this.user()?.id : undefined;
    if (wasViewingAs) this.restoreOwnSession();
    if (targetId != null) void this.auditViewAsEnd(targetId);
    this.clearSession();
    this.router.navigate(['/login']);
  }
}
