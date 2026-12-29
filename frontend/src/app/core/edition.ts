/* What differs between the editions of the app. This is the self-hosted one; the hosted edition, Servie,
   puts src/servie/edition/edition.ts in this file's place (angular.json, configuration "servie"). */

/** The product's name in everything people read. */
export const BRAND: string = 'SVCLand';

/** Servie: people sign in with Google, and the browser reads the files. Never true here. */
export const HOSTED: boolean = false;

/** The colour of the browser's bar in each theme. */
export const BAR_COLOUR = { dark: '#141210', light: '#f6f2ea' } as const;

/** Where the browser keeps something of the organisation's. */
export const storageKey = (name: string): string => `svcland_${name}`;

/** Where it keeps a choice about the app itself, such as the theme. */
export const browserKey = (name: string): string => `svcland_${name}`;

/** An address for what the browser fetches by itself (an <img>); other requests go through the interceptor. */
export const resourceUrl = (path: string): string => path;

/** Asks again and again while a page is open. */
export const poll = (ask: () => void, ms: number): ReturnType<typeof setInterval> => setInterval(ask, ms);

/** The address of a page of the app, to hand to somebody. */
export const pageUrl = (path: string): string => `${location.origin}${path}`;
