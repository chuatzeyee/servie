/**
 * What Servie keeps of a sign-in: in the tab's own storage, so that a closed tab is signed out. Other
 * applications are served from the same origin (chuatzeyee.github.io), so every name begins with
 * "servie." and nothing without it is read or removed.
 */
export const KEYS = {
  refreshToken: 'servie.refresh',
  /** The secret of a sign-in under way, until Google's answer comes back. */
  verifier: 'servie.verifier',
  /** Where the person was going: a hash, never a whole address. */
  goingTo: 'servie.going-to',
  /** Why a sign-in did not finish, to say once. */
  notice: 'servie.notice',
  /** A read-only "View as" session: the organisation, its token and the person. */
  viewing: 'servie.viewing',
} as const;

const OURS = /^servie[._]/;

export type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const attempt = <T>(act: () => T): T | null => {
  try {
    return act();
  } catch {
    return null; // storage is blocked: nothing is kept, and the person signs in again after a reload
  }
};

export const tabStorage: Kept = {
  getItem: (key) => attempt(() => sessionStorage.getItem(key)),
  setItem: (key, value) => void attempt(() => sessionStorage.setItem(key, value)),
  removeItem: (key) => void attempt(() => sessionStorage.removeItem(key)),
};

/** Everything of Servie's in this tab, such as the questions asked of IT help; nothing of anybody else's. */
export function forgetTab(): void {
  attempt(() => {
    const names = Array.from({ length: sessionStorage.length }, (_, at) => sessionStorage.key(at) ?? '');
    for (const name of names) if (OURS.test(name)) sessionStorage.removeItem(name);
  });
}
