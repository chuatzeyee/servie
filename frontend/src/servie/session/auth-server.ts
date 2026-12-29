import { Project } from './project';

/** Supabase Auth, as far as Servie needs it: four requests, so there is no library. */

export interface Tokens {
  readonly access: string;
  readonly refresh: string;
  /** Seconds until the access token runs out. */
  readonly seconds: number;
}

/** 'refused': it said no, and asking again is pointless. 'unreachable': no answer, or its own failure. */
export type TokenAnswer = Tokens | 'refused' | 'unreachable';

export interface SignInOptions {
  /** Google asks which account, even when only one is signed in. */
  readonly chooseAccount?: boolean;
}

export function authorizeUrl(to: Project, challenge: string, back: string, { chooseAccount }: SignInOptions = {}): string {
  const url = new URL(`${to.url}/auth/v1/authorize`);
  const asked = {
    provider: 'google', redirect_to: back, code_challenge: challenge, code_challenge_method: 's256',
    ...(chooseAccount ? { prompt: 'select_account' } : {}),
  };
  for (const [name, value] of Object.entries(asked)) url.searchParams.set(name, value);
  return url.href;
}

function read(body: unknown): TokenAnswer {
  const { access_token, refresh_token, expires_in } = (body ?? {}) as Record<string, unknown>;
  if (typeof access_token !== 'string' || typeof refresh_token !== 'string' || !access_token || !refresh_token) return 'unreachable';
  return { access: access_token, refresh: refresh_token, seconds: typeof expires_in === 'number' && expires_in > 0 ? expires_in : 3600 };
}

async function token(to: Project, grant: 'pkce' | 'refresh_token', body: Record<string, string>): Promise<TokenAnswer> {
  try {
    const answer = await fetch(`${to.url}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: to.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
    });
    if (answer.ok) return read(await answer.json());
    return answer.status >= 500 || answer.status === 429 ? 'unreachable' : 'refused';
  } catch {
    return 'unreachable';
  }
}

export const exchangeCode = (to: Project, code: string, verifier: string): Promise<TokenAnswer> =>
  token(to, 'pkce', { auth_code: code, code_verifier: verifier });

export const renew = (to: Project, refresh: string): Promise<TokenAnswer> => token(to, 'refresh_token', { refresh_token: refresh });

/** Ends this session only: the account's sessions in other applications of the project go on. */
export async function endSession(to: Project, access: string): Promise<void> {
  await fetch(`${to.url}/auth/v1/logout?scope=local`, {
    method: 'POST',
    headers: { apikey: to.key, Authorization: `Bearer ${access}` },
    cache: 'no-store',
    credentials: 'omit',
  }).catch(() => undefined); // the tab forgets the session whatever the server did
}
