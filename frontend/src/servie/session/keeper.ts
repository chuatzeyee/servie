import { Kept, KEYS, forgetTab, tabStorage } from './keys';
import { SignInOptions, Tokens, authorizeUrl, endSession, exchangeCode, renew } from './auth-server';
import { challengeOf, newVerifier } from './pkce';
import { Place, hashOf, placeOf } from './place';
import { Project, project } from './project';

/** A new access token is asked for this long before the one held runs out. */
const EARLY_MS = 60_000;

export type SignInNotice = 'not-finished' | 'unreachable';

/** The sign-in server gave no answer: what is held is still good, and nobody is signed out for it. */
export class Unreachable extends Error {}

export interface KeeperOptions {
  readonly kept?: Kept;
  readonly project?: () => Project;
  readonly now?: () => number;
  readonly leaveFor?: (url: string) => void;
  readonly baseUri?: () => string;
}

/**
 * Keeps the Google sign-in of this tab. The access token is in memory only; the refresh token is in the
 * tab's storage, so a reload carries on. It knows nothing of organisations.
 */
export class SessionKeeper {
  private readonly kept: Kept;
  private readonly project: () => Project;
  private readonly now: () => number;
  private readonly leaveFor: (url: string) => void;
  private readonly baseUri: () => string;
  private access: { token: string; until: number } | null = null;
  private renewing: Promise<string | null> | null = null;

  constructor(options: KeeperOptions = {}) {
    this.kept = options.kept ?? tabStorage;
    this.project = options.project ?? project;
    this.now = options.now ?? Date.now;
    this.leaveFor = options.leaveFor ?? ((url) => location.assign(url));
    this.baseUri = options.baseUri ?? (() => document.baseURI);
  }

  get signedIn(): boolean {
    return this.kept.getItem(KEYS.refreshToken) !== null;
  }

  /** Leaves for Google. The way back is the front page's own address: it must equal an allowed one exactly. */
  async begin(goingTo: Place, options: SignInOptions = {}): Promise<void> {
    const verifier = newVerifier();
    const url = authorizeUrl(this.project(), await challengeOf(verifier), this.baseUri(), options);
    this.kept.setItem(KEYS.verifier, verifier);
    this.kept.setItem(KEYS.goingTo, hashOf(goingTo));
    this.kept.removeItem(KEYS.notice);
    this.leaveFor(url);
  }

  /**
   * Finishes a sign-in with the query that the sign-in server sent back, and says where the person was
   * going. Null: no sign-in was begun in this tab, so what the address says was not asked for here. A link
   * must not be able to sign anybody in or out.
   */
  async finish(search: string): Promise<Place | null> {
    const verifier = this.kept.getItem(KEYS.verifier);
    const goingTo = placeOf(this.kept.getItem(KEYS.goingTo) ?? '');
    this.kept.removeItem(KEYS.verifier);
    this.kept.removeItem(KEYS.goingTo);
    if (!verifier) return null;
    const code = new URLSearchParams(search).get('code');
    const answer = code ? await exchangeCode(this.project(), code, verifier) : 'refused';
    if (typeof answer === 'string') {
      this.kept.setItem(KEYS.notice, (answer === 'refused' ? 'not-finished' : 'unreachable') satisfies SignInNotice);
    } else {
      this.kept.removeItem(KEYS.viewing);
      this.hold(answer);
    }
    return goingTo;
  }

  /** Why the last sign-in did not finish; said once. */
  takeNotice(): SignInNotice | null {
    const notice = this.kept.getItem(KEYS.notice);
    this.kept.removeItem(KEYS.notice);
    return notice === 'not-finished' || notice === 'unreachable' ? notice : null;
  }

  /** The token for a request, or null when nobody is signed in. Throws Unreachable. */
  async accessToken(): Promise<string | null> {
    if (this.access && this.now() < this.access.until - EARLY_MS) return this.access.token;
    return this.renewed();
  }

  /** One renewal, shared by every request that asks while it is under way: a refresh token works once.
   * `refused` is the token that the function would not take: when another is held by now, that is the new one. */
  renewed(refused?: string): Promise<string | null> {
    if (refused && this.access && this.access.token !== refused) return Promise.resolve(this.access.token);
    this.renewing ??= this.renewOnce().finally(() => (this.renewing = null));
    return this.renewing;
  }

  private async renewOnce(): Promise<string | null> {
    const held = this.kept.getItem(KEYS.refreshToken);
    if (held === null) return null;
    const answer = await renew(this.project(), held);
    // signed out, or in again, while this was on its way
    if (this.kept.getItem(KEYS.refreshToken) !== held) return this.access?.token ?? null;
    if (answer === 'unreachable') throw new Unreachable();
    if (answer === 'refused') {
      this.forget();
      return null;
    }
    this.hold(answer);
    return answer.access;
  }

  /** Signs this tab out, and this session only, on the server. */
  async signOut(): Promise<void> {
    const token = await this.accessToken().catch(() => null);
    this.forget();
    if (token) await endSession(this.project(), token);
  }

  /** The tab forgets the session and what was read in it. */
  forget(): void {
    this.access = null;
    for (const key of [KEYS.refreshToken, KEYS.viewing]) this.kept.removeItem(key);
    if (this.kept === tabStorage) forgetTab();
  }

  private hold({ access, refresh, seconds }: Tokens): void {
    this.access = { token: access, until: this.now() + seconds * 1000 };
    this.kept.setItem(KEYS.refreshToken, refresh);
  }
}

let shared: SessionKeeper | undefined;

/** The one keeper of this page. */
export const keeper = (): SessionKeeper => (shared ??= new SessionKeeper());
