import { SessionKeeper, Unreachable } from './keeper';
import { KEYS, Kept, forgetTab } from './keys';
import { base64url, challengeOf, newVerifier } from './pkce';

const PROJECT = { url: 'https://project.example.com', key: 'sb_publishable_test' };

function memory(initial: Record<string, string> = {}): Kept & { all: () => Record<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    all: () => Object.fromEntries(data),
  };
}

const tokens = (n: number, seconds = 3600) => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: seconds });

describe('the keeper of the sign-in', () => {
  let asked: { url: string; body: Record<string, string>; authorization: string | null }[];
  let answer: () => Response | Promise<Response>;
  let now: number;
  let left: string[];

  beforeEach(() => {
    asked = [];
    left = [];
    now = 1_000_000;
    answer = () => Response.json(tokens(asked.length));
    spyOn(globalThis, 'fetch').and.callFake(async (url, init) => {
      asked.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {}, authorization: new Headers(init?.headers).get('authorization') });
      return answer();
    });
  });

  const keeperOn = (kept: Kept) =>
    new SessionKeeper({ kept, project: () => PROJECT, now: () => now, leaveFor: (url) => left.push(url), baseUri: () => 'https://pages.example.com/servie/' });

  it('leaves for Google with the digest of a secret, and an address with nothing added', async () => {
    const kept = memory();
    await keeperOn(kept).begin({ address: 'northwind', path: '/tickets?tab=1' });
    const url = new URL(left[0]);
    expect(url.origin + url.pathname).toBe('https://project.example.com/auth/v1/authorize');
    expect(url.searchParams.get('redirect_to')).toBe('https://pages.example.com/servie/');
    expect(url.searchParams.get('provider')).toBe('google');
    expect(url.searchParams.get('prompt')).toBeNull();
    const secret = kept.all()[KEYS.verifier];
    expect(url.searchParams.get('code_challenge')).toBe(await challengeOf(secret));
    expect(left[0]).not.toContain(secret);
  });

  it('comes back to the page that was asked for, signed in', async () => {
    const kept = memory();
    const keeper = keeperOn(kept);
    await keeper.begin({ address: 'northwind', path: '/tickets?tab=1' });
    const secret = kept.all()[KEYS.verifier];
    expect(await keeper.finish('?code=abc')).toEqual({ address: 'northwind', path: '/tickets?tab=1' });
    expect(asked[0].body).toEqual({ auth_code: 'abc', code_verifier: secret });
    expect(keeper.signedIn).toBeTrue();
    expect(await keeper.accessToken()).toBe('access-1');
    expect(kept.all()).toEqual({ [KEYS.refreshToken]: 'refresh-1' }); // never the access token
  });

  it('takes nothing from a link that nobody here asked for', async () => {
    const kept = memory({ [KEYS.refreshToken]: 'mine' });
    const keeper = keeperOn(kept);
    expect(await keeper.finish('?code=somebody-elses')).toBeNull();
    expect(await keeper.finish('?error=access_denied')).toBeNull();
    expect(asked).toEqual([]);
    expect(kept.all()).toEqual({ [KEYS.refreshToken]: 'mine' });
  });

  it('says once why a sign-in was not finished', async () => {
    for (const [query, reply, notice] of [
      ['?error=access_denied', () => Response.json({}), 'not-finished'],
      ['?code=old', () => Response.json({}, { status: 400 }), 'not-finished'],
      ['?code=abc', () => Response.json({}, { status: 503 }), 'unreachable'],
      ['?code=abc', () => Promise.reject(new TypeError('offline')), 'unreachable'],
    ] as const) {
      answer = reply;
      const keeper = keeperOn(memory());
      await keeper.begin({ address: 'northwind', path: '/board' });
      expect(await keeper.finish(query)).toEqual({ address: 'northwind', path: '/board' });
      expect(keeper.signedIn).toBeFalse();
      expect(keeper.takeNotice()).withContext(query).toBe(notice);
      expect(keeper.takeNotice()).toBeNull();
    }
  });

  it('renews a token before it runs out, once for all that wait for it', async () => {
    const kept = memory({ [KEYS.refreshToken]: 'refresh-0' });
    const keeper = keeperOn(kept);
    expect(await Promise.all([keeper.accessToken(), keeper.accessToken(), keeper.accessToken()])).toEqual(['access-1', 'access-1', 'access-1']);
    expect(asked.map(({ body }) => body)).toEqual([{ refresh_token: 'refresh-0' }]);
    now += 3600_000 - 59_000;
    expect(await keeper.accessToken()).toBe('access-2');
    expect(asked[1].body).toEqual({ refresh_token: 'refresh-1' });
    // a request that was refused with the first one gets the one held by now, with no further renewal
    expect(await keeper.renewed('access-1')).toBe('access-2');
    expect(asked.length).toBe(2);
  });

  it('signs nobody out for want of an answer', async () => {
    const kept = memory({ [KEYS.refreshToken]: 'refresh-0' });
    const keeper = keeperOn(kept);
    for (const reply of [() => Response.json({}, { status: 500 }), () => Response.json({}, { status: 429 }), () => Promise.reject(new TypeError('offline'))]) {
      answer = reply;
      await expectAsync(keeper.accessToken()).toBeRejectedWithError(Unreachable);
      expect(keeper.signedIn).toBeTrue();
    }
  });

  it('forgets a session that the server has ended', async () => {
    answer = () => Response.json({ error_code: 'refresh_token_not_found' }, { status: 400 });
    const kept = memory({ [KEYS.refreshToken]: 'refresh-0', [KEYS.viewing]: '{}' });
    const keeper = keeperOn(kept);
    expect(await keeper.accessToken()).toBeNull();
    expect(kept.all()).toEqual({});
  });

  it('keeps a sign-out that came while a renewal was under way', async () => {
    const kept = memory({ [KEYS.refreshToken]: 'refresh-0' });
    const keeper = keeperOn(kept);
    const token = keeper.accessToken();
    keeper.forget();
    expect(await token).toBeNull();
    expect(keeper.signedIn).toBeFalse();
  });

  it('signs out of its own session only, and touches nothing of the other application on this origin', async () => {
    const orbits = { 'orbit.rt': 'theirs', 'orbit.workspace': '{}' };
    const kept = memory({ [KEYS.refreshToken]: 'refresh-0', ...orbits });
    await keeperOn(kept).signOut();
    expect(asked.at(-1)!.url).toBe('https://project.example.com/auth/v1/logout?scope=local');
    expect(asked.at(-1)!.authorization).toBe('Bearer access-1');
    expect(kept.all()).toEqual(orbits);
  });

  it('clears the tab of its own names, and of no others', () => {
    sessionStorage.setItem('servie_northwind_ithelp_v1', '[]');
    sessionStorage.setItem(KEYS.notice, 'x');
    sessionStorage.setItem('orbit.rt', 'theirs');
    sessionStorage.setItem('serviette', 'nobody knows');
    forgetTab();
    expect(['servie_northwind_ithelp_v1', KEYS.notice, 'orbit.rt', 'serviette'].map((key) => sessionStorage.getItem(key))).toEqual([null, null, 'theirs', 'nobody knows']);
    sessionStorage.removeItem('orbit.rt');
    sessionStorage.removeItem('serviette');
  });
});

describe('proof of the secret', () => {
  it('is the digest of RFC 7636, appendix B', async () => {
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes secrets that an address can hold', () => {
    expect(newVerifier()).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(newVerifier()).not.toBe(newVerifier());
    expect(base64url(new Uint8Array([251, 255]))).toBe('-_8');
  });
});
