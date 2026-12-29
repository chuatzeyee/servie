// The caller's token: Supabase Auth's, or this function's own for a "View as" session.
import { createRemoteJWKSet, decodeJwt, type JWTPayload, jwtVerify, SignJWT } from "jose";
import { projectUrl, signingKey } from "./env.ts";
import { refuse } from "./errors.ts";

const ISSUER = `${projectUrl}/auth/v1`;
const OWN_ISSUER = "servie";
const VIEW_AS_MINUTES = 30;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// fetched once for each worker, and again when a token names a key that is not in it
const keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));

/** The account that signed in, and its session: all that is believed of a token. */
export interface Caller {
  account: string;
  session: string;
}
export interface ViewAs extends Caller {
  /** The organisation's id, the administrator who looks and the person they look as. */
  org: string;
  viewer: number;
  target: number;
}

function caller(payload: JWTPayload): Caller {
  const { sub, session_id } = payload;
  if (typeof sub !== "string" || typeof session_id !== "string" || !UUID.test(sub) || !UUID.test(session_id)) {
    refuse(401, "Invalid or expired token");
  }
  return { account: sub, session: session_id };
}

export async function readToken(header: string | null): Promise<Caller | ViewAs> {
  const token = /^bearer +(.+)$/i.exec(header ?? "")?.[1];
  if (!token) refuse(401, "Not authenticated");
  try {
    if (decodeJwt(token).iss === OWN_ISSUER) {
      const { payload } = await jwtVerify(token, signingKey, { issuer: OWN_ISSUER, algorithms: ["HS256"] });
      return { ...caller(payload), org: payload.org as string, viewer: payload.va as number, target: payload.target as number };
    }
    const { payload } = await jwtVerify(token, keys, { issuer: ISSUER, audience: "authenticated", algorithms: ["ES256", "RS256"] });
    if (payload.role !== "authenticated" || payload.is_anonymous === true) refuse(401, "Invalid or expired token");
    return caller(payload);
  } catch {
    refuse(401, "Invalid or expired token");
  }
}

/** A read-only session in which every route sees `target`'s access (POST /api/access/view-as). It lives
 * no longer than the administrator's own sign-in. */
export const viewAsToken = ({ account, session, org, viewer, target }: ViewAs): Promise<string> =>
  new SignJWT({ session_id: session, org, va: viewer, target }).setProtectedHeader({ alg: "HS256" })
    .setIssuer(OWN_ISSUER).setSubject(account).setIssuedAt().setExpirationTime(`${VIEW_AS_MINUTES}m`).sign(signingKey);
