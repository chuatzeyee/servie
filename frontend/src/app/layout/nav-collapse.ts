// Whether the desktop sidebar is folded to its icon rail, remembered per browser.

import { browserKey } from '../core/edition';

export const NAV_COLLAPSED_KEY = browserKey('navCollapsed');

/** A stored value as a flag: only 'true' (or '1') folds the sidebar; anything else keeps it open. */
export function parseNavCollapsed(raw: string | null | undefined): boolean {
  return raw === 'true' || raw === '1';
}

/** localStorage, or null where the browser blocks it (reading the property itself can throw). */
function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readNavCollapsed(storage: Pick<Storage, 'getItem'> | null = browserStorage()): boolean {
  try {
    return parseNavCollapsed(storage?.getItem(NAV_COLLAPSED_KEY));
  } catch {
    return false;
  }
}

/** Remembers the choice; when storage is blocked or full it simply lasts for this visit. */
export function writeNavCollapsed(
  collapsed: boolean,
  storage: Pick<Storage, 'setItem'> | null = browserStorage(),
): void {
  try {
    storage?.setItem(NAV_COLLAPSED_KEY, String(collapsed));
  } catch {
    // private mode or quota: nothing else to do
  }
}
