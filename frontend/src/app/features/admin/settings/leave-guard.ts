import { Route } from '@angular/router';

/**
 * Asks before the router leaves a page of which one tab holds unsaved changes: to another page, and to another tab,
 * which is the same route with another `?tab=`. The route's own table cannot say so for one tab alone.
 * Returns what takes the question away again.
 */
export function guardWhileOpen(route: Route, mayLeave: () => boolean): () => void {
  const { canDeactivate, runGuardsAndResolvers } = route;
  route.canDeactivate = [...(canDeactivate ?? []), () => mayLeave()];
  route.runGuardsAndResolvers = 'paramsOrQueryParamsChange';
  return () => void Object.assign(route, { canDeactivate, runGuardsAndResolvers });
}
