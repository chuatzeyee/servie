/**
 * Where a page of Servie is. GitHub Pages serves one file, so everything is behind the #:
 *
 *   #/o/<address>/<path>   a page of an organisation, where <path> is the self-hosted app's own
 *   #/<path>               a page of nobody's: the front page, the choice of organisation, the terms
 *
 * One load of the page stays in one place. What the app keeps in memory is then never another
 * organisation's: going to another place loads the page again (session/moves.ts).
 */
export interface Place {
  /** The organisation's address, or null. */
  readonly address: string | null;
  /** The path inside the place, with its query: begins with a slash. */
  readonly path: string;
}

/** The function's rule (servie.address_shape): 3 to 32 letters, digits and single hyphens. */
const ADDRESS = /^(?!.*--)[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

export const isAddress = (text: string): boolean => ADDRESS.test(text);

export function placeOf(hash: string): Place {
  const inside = hash.replace(/^#/, '');
  if (!inside.startsWith('/')) return { address: null, path: '/' };
  const [, address, rest] = /^\/o\/([^/?]*)(.*)$/.exec(inside) ?? [];
  if (address === undefined || !isAddress(address)) return { address: null, path: address === undefined ? inside : '/' };
  return { address, path: rest.startsWith('/') ? rest : `/${rest}` };
}

/** The part after the address of the page: '#/o/northwind/tickets'. */
export const hashOf = ({ address, path }: Place): string => `#${address === null ? '' : `/o/${address}`}${path}`;

let held: Place | undefined;

/** For a link to another place: '#/o/northwind/admin?tab=people'. */
export const pageHash = (path: string, address: string | null = null): string => hashOf({ address, path });

/** The place that this load of the page began in. */
export function here(): Place {
  held ??= placeOf(location.hash);
  return held;
}

/** For the tests: as if the page had been loaded at this address. */
export function loadedAt(hash: string | null): void {
  held = hash === null ? undefined : placeOf(hash);
}

/** A whole address, to hand to somebody. */
export const linkTo = (place: Place): string => new URL(hashOf(place), document.baseURI).href;
