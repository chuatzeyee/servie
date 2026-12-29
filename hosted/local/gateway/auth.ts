// A stand-in for Supabase Auth with Google as its only provider, for a local stack only. It writes the
// rows that the real one writes for a Google sign-in and signs tokens in the same form, with a key made
// at each start.
//
//   GET  /auth/v1/authorize?provider=google&redirect_to=...&test_persona=ada   signs in at once
//   POST /auth/v1/token?grant_type=pkce | refresh_token
//   POST /auth/v1/logout
//   POST /auth/v1/stand-in   {"email", "name"?, "verified"?, "lasts"?}   the same for a test, answers the
//                            tokens; "lasts" is in seconds, and a token of -60 has expired
import pg from "pg";
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";

const ISSUER = "http://127.0.0.1:9000/auth/v1";
const HOUR = 3600;
const LOCAL_PAGE = /^http:\/\/(([a-z0-9-]{1,63}\.){0,3}localhost|127\.0\.0\.1)(:\d+)?\//;

const { publicKey, privateKey } = await generateKeyPair("ES256");
const kid = crypto.randomUUID();
export const publicKeys = { keys: [{ ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig", key_ops: ["verify"] }] };

const db = new pg.Pool({ connectionString: Deno.env.get("GATEWAY_DB_URL"), max: 2 });
const codes = new Map<string, { email: string; challenge: string }>();

interface Account {
  id: string;
  email: string;
  identity: Record<string, unknown>;
}

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** One after another: two first sign-ins of an address at once would both make its account. */
let last: Promise<unknown> = Promise.resolve();
function accountOf(email: string, name: string, verified: boolean): Promise<Account> {
  const mine = last.then(() => findOrMake(email, name, verified));
  last = mine.catch(() => undefined);
  return mine;
}

/** The account of an address, made on its first sign-in. Google's number for it follows from the address. */
async function findOrMake(email: string, name: string, verified: boolean): Promise<Account> {
  const sub = [...(await digest(email.toLowerCase()))].map((byte) => String(byte % 10)).join("").slice(0, 21);
  const identity = { iss: "https://accounts.google.com", sub, email, email_verified: verified, name, full_name: name };
  const { rows } = await db.query(
    `with known as (select user_id from auth.identities where provider = 'google' and provider_id = $1),
     made as (
       insert into auth.users (id, aud, role, email, raw_user_meta_data)
       select gen_random_uuid(), 'authenticated', 'authenticated', $2, $3::jsonb where not exists (select 1 from known)
       returning id)
     select user_id as id, false as fresh from known union all select id, true from made`,
    [sub, email, JSON.stringify(identity)],
  );
  await db.query(
    `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
     values ($1, $2, $3, 'google', now())
     on conflict (provider_id, provider) do update set identity_data = excluded.identity_data, last_sign_in_at = now()`,
    [sub, rows[0].id, JSON.stringify(identity)],
  );
  return { id: rows[0].id, email, identity };
}

async function tokens(account: Account, session: string, lasts = HOUR) {
  const now = Math.floor(Date.now() / 1000);
  const appData = { provider: "google", providers: ["google"] };
  const access_token = await new SignJWT({
    email: account.email, phone: "", app_metadata: appData, user_metadata: account.identity, role: "authenticated",
    aal: "aal1", amr: [{ method: "oauth", timestamp: now }], session_id: session, is_anonymous: false,
  }).setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
    .setIssuer(ISSUER).setSubject(account.id).setAudience("authenticated").setIssuedAt(now).setExpirationTime(now + lasts)
    .sign(privateKey);
  const refresh_token = crypto.randomUUID();
  await db.query("insert into auth.stand_in_refresh (token, session_id) values ($1, $2)", [refresh_token, session]);
  return {
    access_token, token_type: "bearer", expires_in: lasts, expires_at: now + lasts, refresh_token,
    user: { id: account.id, aud: "authenticated", role: "authenticated", email: account.email, app_metadata: appData, user_metadata: account.identity },
  };
}

async function signIn(email: string, name: string, verified = true, lasts = HOUR) {
  const account = await accountOf(email, name, verified);
  const { rows } = await db.query("insert into auth.sessions (user_id) values ($1) returning id", [account.id]);
  return tokens(account, rows[0].id, lasts);
}

const nameOf = (email: string) => email.split("@")[0].replaceAll(/[-_.]+/g, " ").replace(/^./, (first) => first.toUpperCase());

function authorize(url: URL): Response {
  const persona = url.searchParams.get("test_persona") ?? "";
  const back = url.searchParams.get("redirect_to") ?? "";
  if (!/^[a-z0-9][a-z0-9._-]{1,40}$/.test(persona) || !LOCAL_PAGE.test(back)) {
    return refuse(400, "validation_failed", "test_persona and a local redirect_to are needed");
  }
  const code = crypto.randomUUID();
  codes.set(code, { email: `${persona}@example.com`, challenge: url.searchParams.get("code_challenge") ?? "" });
  const target = new URL(back);
  target.searchParams.set("code", code);
  return new Response(null, { status: 302, headers: { location: target.toString() } });
}

async function exchange(url: URL, body: Record<string, unknown>): Promise<Response> {
  if (url.searchParams.get("grant_type") === "pkce") {
    const held = codes.get(String(body.auth_code));
    if (!held || held.challenge !== base64url((await digest(String(body.code_verifier ?? ""))).buffer as ArrayBuffer)) {
      return refuse(400, "flow_state_not_found", "invalid flow state, no valid flow state found");
    }
    codes.delete(String(body.auth_code));
    return answer(await signIn(held.email, nameOf(held.email)));
  }
  const { rows } = await db.query(
    `update auth.stand_in_refresh r set revoked = true from auth.sessions s, auth.identities i
     where r.token = $1 and not r.revoked and s.id = r.session_id and i.user_id = s.user_id
     returning s.id as session, i.user_id as id, i.identity_data as identity`,
    [String(body.refresh_token ?? "")],
  );
  if (!rows.length) return refuse(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
  const { session, id, identity } = rows[0];
  return answer(await tokens({ id, email: identity.email, identity }, session));
}

async function logout(request: Request): Promise<Response> {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  try {
    const { payload } = await jwtVerify(token, publicKey, { issuer: ISSUER });
    await db.query("delete from auth.sessions where id = $1", [payload.session_id]);
    return answer(null, 204);
  } catch {
    return refuse(401, "bad_jwt", "invalid JWT");
  }
}

const HEADERS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
const answer = (body: unknown, status = 200) =>
  status === 204 ? new Response(null, { status, headers: HEADERS }) : Response.json(body, { status, headers: HEADERS });
const refuse = (status: number, error_code: string, msg: string) => answer({ code: status, error_code, msg }, status);

export async function answerAuth(request: Request, url: URL): Promise<Response> {
  const asked = `${request.method} ${url.pathname.slice("/auth/v1".length)}`;
  if (request.method === "OPTIONS") return answer(null, 204);
  if (asked === "GET /authorize") return authorize(url);
  if (asked === "POST /logout") return logout(request);
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  if (asked === "POST /token") return exchange(url, body);
  if (asked === "POST /stand-in") {
    return answer(await signIn(body.email, body.name ?? nameOf(body.email), body.verified ?? true, body.lasts ?? HOUR));
  }
  return refuse(404, "not_found", "this stand-in answers authorize, token and logout only");
}
