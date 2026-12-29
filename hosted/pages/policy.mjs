// The project that a build talks to, and the content security policy that lets it talk to nothing else.

const PROJECT = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;
const LOCAL = /^http:\/\/127\.0\.0\.1:\d{2,5}$/;

/** The two repository variables, or an error that says what is wrong. `local` allows a stack on this machine. */
export function readProject({ SERVIE_PROJECT_URL: url = '', SERVIE_PUBLISHABLE_KEY: key = '' }, local = false) {
  if (!PROJECT.test(url) && !(local && LOCAL.test(url))) {
    throw new Error('SERVIE_PROJECT_URL must be https://<project>.supabase.co, with nothing after it');
  }
  if (!publicKey(key)) {
    throw new Error('SERVIE_PUBLISHABLE_KEY must be the publishable key (sb_publishable_...), never a secret one');
  }
  return { url, key };
}

const publicKey = (key) => /^sb_publishable_[A-Za-z0-9_-]{10,100}$/.test(key);

/** The function, Supabase Auth and the site itself; frames, objects and forms nowhere. */
export function policyFor({ url }) {
  const own = `${url}/functions/v1/servie/`;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // Angular adds its components' styles to the page
    `img-src 'self' data: blob: ${own}`,
    "font-src 'self'",
    `connect-src ${own} ${url}/auth/v1/`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}
