import { keeper } from './session/keeper';
import { hashOf } from './session/place';

/** Google's answer comes back as a query of the front page's address: it is used once, and taken out of the
 * address before the app starts and reads where it is. */
async function start(): Promise<void> {
  const query = new URLSearchParams(location.search);
  if (query.has('code') || query.has('error')) {
    const goingTo = await keeper().finish(location.search);
    history.replaceState(null, '', new URL(goingTo ? hashOf(goingTo) : '#/', document.baseURI));
  }
  (await import('./bootstrap')).run();
}

void start();
