/** Proof Key for Code Exchange (RFC 7636): the tab shows the sign-in server the digest of a secret, and
 * proves that it holds the secret when the code comes back. */

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** 48 random bytes as 64 characters, within the 43 to 128 that the standard allows. */
export const newVerifier = (): string => base64url(crypto.getRandomValues(new Uint8Array(48)));

export const challengeOf = async (verifier: string): Promise<string> =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
