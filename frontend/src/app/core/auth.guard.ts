import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { AccessLevel, ModuleKey } from './models';
import { firstVisiblePath, pathOf } from '../layout/nav-items';

export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  if (auth.token && auth.user()) { return true; }
  const router = inject(Router);
  return router.createUrlTree(['/login']);
};

/** A route guard tagged with the module (and level) it checks, so tests can assert a route's
 * guard matches the module its nav item declares without duplicating the mapping. */
export type GatedCanActivateFn = CanActivateFn & { readonly module: ModuleKey; readonly level: AccessLevel };

/** Denies navigation into `module` below `level`. A denial never bounces to another guarded
 * route (that's how `/dashboard` used to loop): it lands on the first destination the user can
 * actually view, or `/no-access` if there isn't one. The path just denied is explicitly excluded
 * from that search too — belt and braces against ever landing back on it, even if a nav item's
 * declared level and its route's guard level were to drift apart. */
export function accessGuard(module: ModuleKey, level: AccessLevel = 'view'): GatedCanActivateFn {
  const guard: CanActivateFn = (_route, state) => {
    const auth = inject(AuthService);
    if (auth.can(module, level)) { return true; }
    const router = inject(Router);
    const deniedPath = pathOf(state.url);
    const fallback = firstVisiblePath((m, lvl) => auth.can(m, lvl), deniedPath) ?? '/no-access';
    return router.createUrlTree([fallback]);
  };
  return Object.assign(guard, { module, level });
}
