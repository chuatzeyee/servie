import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { firstValueFrom, fromEvent } from 'rxjs';
import { ApiService } from '@app/core/api.service';
import { AccessLevel, ModuleKey, User } from '@app/core/models';
import { SignInOptions } from '@servie/session/auth-server';
import { keeper } from '@servie/session/keeper';
import { KEYS, tabStorage } from '@servie/session/keys';
import { here } from '@servie/session/place';
import { Refusal, refusalOf } from '@servie/session/refusal';

/* Servie: takes the place of src/app/core/auth.service.ts, with the same names for what the pages use.
   Google signs people in (session/keeper.ts); who they are in the organisation is the function's answer to
   GET /users/me, held in memory only. */

const LEVEL_ORDER: Record<AccessLevel, number> = { hidden: 0, view: 1, edit: 2, manage: 3 };
/** Access is read again when the tab is looked at, but not more often than this: every call is counted. */
const REREAD_MS = 5 * 60_000;

interface Viewing {
  readonly address: string | null;
  readonly token: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly session = keeper();
  private viewing = readViewing();
  private readAt = 0;
  /** Where to go once somebody is let in: the page that was asked for. */
  private goingTo = pathOf(here().path);

  readonly user = signal<User | null>(null);
  readonly viewingAs = signal(this.viewing !== null);
  /** Why nobody is let in; null while somebody is. The page at /login says it. */
  readonly refusal = signal<Refusal | null>(this.session.signedIn ? null : { kind: 'signed-out' });

  constructor() {
    fromEvent(window, 'focus')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (Date.now() - this.readAt > REREAD_MS) void this.refresh();
      });
  }

  /** What the guards ask: whether anybody is signed in. The token itself is requestToken()'s. */
  get token(): string | null {
    return this.viewing?.token ?? (this.session.signedIn ? 'google' : null);
  }

  /** The token of one request; null when nobody is signed in. Throws Unreachable. */
  requestToken(): Promise<string | null> {
    return this.viewing ? Promise.resolve(this.viewing.token) : this.session.accessToken();
  }

  /** After a 401: a new token, unless the session is a "View as" one, which has only the one. */
  renewedToken(refused: string): Promise<string | null> {
    return this.viewing ? Promise.resolve(null) : this.session.renewed(refused);
  }

  can(module: ModuleKey, level: AccessLevel = 'view'): boolean {
    const grant = this.user()?.access?.[module];
    return !!grant && LEVEL_ORDER[grant.level] >= LEVEL_ORDER[level];
  }

  /** Leaves for Google, to come back to the page that was asked for. */
  signIn(options: SignInOptions = {}): Promise<void> {
    return this.session.begin({ address: here().address, path: this.goingTo }, options);
  }

  /** Reads who the caller is here. A failure leaves whoever was let in where they are. */
  async refresh(): Promise<void> {
    if (!this.token) return;
    const { viewing } = this;
    try {
      const user = await firstValueFrom(this.api.get<User>('/users/me'));
      if (this.viewing !== viewing || !this.token) return; // answered for a session that is over
      this.readAt = Date.now();
      this.user.set(user);
      this.refusal.set(null);
    } catch (error) {
      if (!this.user() && this.token) this.refusal.set((error instanceof HttpErrorResponse && refusalOf(error)) || { kind: 'unreachable' });
    }
  }

  /** Asks again after a refusal, and goes on when the answer is another one. */
  async tryAgain(): Promise<void> {
    await this.refresh();
    if (this.user()) this.goOn();
  }

  /** To the page that was asked for. */
  goOn(): void {
    void this.router.navigateByUrl(this.goingTo);
  }

  /** The function let a request of a signed-in page in no longer. */
  refused(refusal: Refusal): void {
    if (this.viewing) return this.handleSessionExpired();
    if (this.user()) this.goingTo = pathOf(this.router.url);
    if (refusal.kind === 'signed-out') this.session.forget();
    this.user.set(null);
    this.refusal.set(refusal);
    void this.router.navigateByUrl('/login');
  }

  /** Starts a read-only "View as" session on `userId`. */
  async startViewAs(userId: number): Promise<void> {
    if (!this.user()) return;
    const { access_token, user } = await firstValueFrom(
      this.api.post<{ access_token: string; user: User }>(`/access/view-as/${userId}`));
    this.view({ address: here().address, token: access_token });
    this.user.set(user);
  }

  /** Ends it: back to the administrator's own session, and into the record. */
  async endViewAs(): Promise<void> {
    const target = this.user()?.id;
    this.view(null);
    this.user.set(null);
    await this.refresh();
    if (target !== undefined) await firstValueFrom(this.api.post('/access/view-as/end', { target_id: target })).catch(() => undefined);
    void this.router.navigate(['/admin'], { queryParams: { tab: 'access' } });
  }

  /** A "View as" session lasts half an hour: then the administrator's own goes on. */
  handleSessionExpired(): void {
    if (this.viewing) void this.endViewAs();
    else this.refused({ kind: 'signed-out' });
  }

  /** Signs out of Servie in this tab, and of nothing else. */
  logout(): void {
    this.viewing = null;
    this.viewingAs.set(false);
    this.goingTo = '/';
    void this.session.signOut();
    this.user.set(null);
    this.refusal.set({ kind: 'signed-out' });
    void this.router.navigateByUrl('/login');
  }

  private view(viewing: Viewing | null): void {
    this.viewing = viewing;
    this.viewingAs.set(viewing !== null);
    if (viewing) tabStorage.setItem(KEYS.viewing, JSON.stringify(viewing));
    else tabStorage.removeItem(KEYS.viewing);
  }
}

/** The sign-in page itself is nowhere to go on to. */
const pathOf = (path: string): string => (/^\/login(?=$|[?#/])/.test(path) ? '/' : path);

function readViewing(): Viewing | null {
  try {
    const kept = JSON.parse(tabStorage.getItem(KEYS.viewing) ?? 'null') as Viewing | null;
    return kept && typeof kept.token === 'string' && kept.address === here().address ? kept : null;
  } catch {
    return null;
  }
}
