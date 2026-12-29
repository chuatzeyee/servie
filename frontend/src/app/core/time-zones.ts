/** The browser's own list of time zones, with UTC and `held`, which it may leave out. */
export function timeZones(held: string): string[] {
  return [...new Set(['UTC', held, ...Intl.supportedValuesOf('timeZone')])].filter(Boolean).sort();
}
