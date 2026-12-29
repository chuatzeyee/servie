// Which Home layout the user chose (Editorial or Glance), remembered per browser.

import { browserKey } from '../../core/edition';
export type HomeMode = 'editorial' | 'glance';

export const HOME_MODE_KEY = browserKey('homeMode');
export const DEFAULT_HOME_MODE: HomeMode = 'editorial';
export const HOME_MODES: readonly { value: HomeMode; label: string }[] = [
  { value: 'editorial', label: 'Editorial' },
  { value: 'glance', label: 'Glance' },
];

export function isHomeMode(value: unknown): value is HomeMode {
  return value === 'editorial' || value === 'glance';
}

/**
 * A stored value as a mode: the plain name, or the same name JSON-encoded ('"glance"').
 * Anything else (missing, broken JSON, an unknown name, a non-string) falls back to the default.
 */
export function parseHomeMode(raw: string | null | undefined): HomeMode {
  if (typeof raw !== 'string') return DEFAULT_HOME_MODE;
  if (isHomeMode(raw)) return raw;
  try {
    const value: unknown = JSON.parse(raw);
    return isHomeMode(value) ? value : DEFAULT_HOME_MODE;
  } catch {
    return DEFAULT_HOME_MODE;
  }
}

/** localStorage, or null where the browser blocks it (reading the property itself can throw). */
function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readHomeMode(storage: Pick<Storage, 'getItem'> | null = browserStorage()): HomeMode {
  try {
    return parseHomeMode(storage?.getItem(HOME_MODE_KEY));
  } catch {
    return DEFAULT_HOME_MODE;
  }
}

/** Remembers the choice; when storage is blocked or full it simply lasts for this visit. */
export function writeHomeMode(mode: HomeMode, storage: Pick<Storage, 'setItem'> | null = browserStorage()): void {
  try {
    storage?.setItem(HOME_MODE_KEY, mode);
  } catch {
    // private mode or quota: nothing else to do
  }
}
