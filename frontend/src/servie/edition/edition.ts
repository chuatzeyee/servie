import { here, linkTo } from '@servie/session/place';
import { functionUrl } from '@servie/session/project';

/* Servie, the hosted edition: takes the place of src/app/core/edition.ts, which says what each of these is. */

export const BRAND: string = 'Servie';
export const HOSTED: boolean = true;
export const BAR_COLOUR = { dark: '#0f141b', light: '#e9edf0' } as const;

/** Under the organisation's address: somebody in two organisations never sees one's in the other. */
export const storageKey = (name: string): string => `servie_${here().address ?? ''}_${name}`;
export const browserKey = (name: string): string => `servie_${name}`;

/** An <img> sends no header, so the organisation is in the address. */
export function resourceUrl(path: string): string {
  const org = here().address;
  return `${functionUrl()}${path}${org ? `${path.includes('?') ? '&' : '?'}org=${org}` : ''}`;
}

/** Calls are counted, for all organisations together: five times as seldom, and not from a tab that nobody sees. */
export const poll = (ask: () => void, ms: number): ReturnType<typeof setInterval> =>
  setInterval(() => {
    if (!document.hidden) ask();
  }, ms * 5);

export const pageUrl = (path: string): string => linkTo({ address: here().address, path });
