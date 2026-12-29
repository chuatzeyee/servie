import { HashLocationStrategy, LocationStrategy } from '@angular/common';
import { Injectable, Provider } from '@angular/core';
import { Place, hashOf, here, placeOf } from './place';

/** The router sees only the path inside the place, so that the app's own addresses ('/tickets') are the same
 * in both editions, and the organisation's address is put before them on the way out. */
@Injectable()
export class PlaceLocationStrategy extends HashLocationStrategy {
  override path(includeHash?: boolean): string {
    return placeOf(`#${super.path(includeHash)}`).path;
  }

  override prepareExternalUrl(internal: string): string {
    return hashOf({ address: here().address, path: internal.startsWith('/') ? internal : `/${internal}` });
  }
}

export const providePlace = (): Provider => ({ provide: LocationStrategy, useClass: PlaceLocationStrategy });

/** Goes to another place, or to another path of this one, with a page loaded afresh. */
export function moveTo(place: Place): void {
  history.pushState(null, '', new URL(hashOf(place), document.baseURI));
  location.reload();
}

/** Somebody typed or followed an address in another place: the page is loaded again, before the router sees it. */
export function reloadBetweenPlaces(view: Window = window): void {
  const began = here().address;
  const left = (event: Event): void => {
    if (placeOf(view.location.hash).address === began) return;
    event.stopImmediatePropagation();
    view.location.reload();
  };
  view.addEventListener('popstate', left);
  view.addEventListener('hashchange', left);
}
