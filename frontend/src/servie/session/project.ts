/** The Supabase project, public by design: the key opens nothing that a signed-out visitor may not call.
 * hosted/pages/finish.mjs writes both into the page's head, so that one build can serve any project. */
export interface Project {
  /** Its address, with no path. */
  readonly url: string;
  /** The publishable key: what Supabase Auth asks every caller for. */
  readonly key: string;
}

const meta = (name: string): string =>
  document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? '';

export const project = (): Project => ({ url: meta('servie-project').replace(/\/+$/, ''), key: meta('servie-key') });

/** Where the function answers. Its paths are the self-hosted server's: /api/... */
export const functionUrl = (): string => `${project().url}/functions/v1/servie`;
