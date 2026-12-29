import { AuthService } from './auth.service';

/** How long app start waits for /users/me when there is no stored access map yet. */
export const ACCESS_INIT_TIMEOUT_MS = 10_000;

/**
 * APP_INITIALIZER factory for the signed-in user's access map.
 *
 * No stored access map, organisation's words or ticket system: block start-up on a refresh, for at most
 * ACCESS_INIT_TIMEOUT_MS. Fail-closed either way: can() denies without an access map, so a refresh that
 * fails or times out leaves every route guard denying rather than a blank page.
 *
 * A stored access map: start with it straight away and refresh it in the background, so a profile or
 * override change made since the last visit lands without waiting for the tab to regain focus.
 */
export function initAccess(auth: AuthService): () => Promise<void> {
  return () => {
    if (!auth.token) return Promise.resolve();
    const user = auth.user();
    if (user?.access && user.words && user.ticket_system) {
      void auth.refresh();
      return Promise.resolve();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ACCESS_INIT_TIMEOUT_MS);
    });
    return Promise.race([auth.refresh(), timeout]).finally(() => clearTimeout(timer));
  };
}
