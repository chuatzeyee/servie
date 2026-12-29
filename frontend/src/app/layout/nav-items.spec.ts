import { Route } from '@angular/router';
import { AccessLevel, ModuleKey } from '../core/models';
import { routes } from '../app.routes';
import { GatedCanActivateFn } from '../core/auth.guard';
import { BAR_PATHS, NAV_ITEMS, firstVisiblePath, isActive, pathOf, visibleItems } from './nav-items';

/** A `can` stub backed by an allow-list, standing in for `AuthService.can`. */
function canFn(allowed: ModuleKey[]): (module: ModuleKey) => boolean {
  return (module) => allowed.includes(module);
}

function segmentsMatch(routeSegs: string[], navSegs: string[]): boolean {
  return routeSegs.length === navSegs.length
    && routeSegs.every((seg, i) => seg.startsWith(':') || seg === navSegs[i]);
}

/** Walks app.routes.ts to find the module and level the route at `path` is guarded with, so a
 * spec can assert both against what its nav item declares without hand-duplicating the mapping. */
function findGuard(path: string): { module: ModuleKey; level: AccessLevel } | undefined {
  const navSegs = path.split('/').filter(Boolean);
  function walk(route: Route, prefix: string[]): { module: ModuleKey; level: AccessLevel } | undefined {
    const segs = [...prefix, ...(route.path ?? '').split('/').filter(Boolean)];
    const guard = (route.canActivate ?? []).find(
      (g): g is GatedCanActivateFn => typeof g === 'function' && 'module' in g,
    );
    if (guard && segmentsMatch(segs, navSegs)) return { module: guard.module, level: guard.level };
    for (const child of route.children ?? []) {
      const found = walk(child, segs);
      if (found) return found;
    }
    return undefined;
  }
  for (const route of routes) {
    const found = walk(route, []);
    if (found) return found;
  }
  return undefined;
}

describe('nav-items', () => {
  it('starts the app with Home then Tickets', () => {
    expect(NAV_ITEMS.slice(0, 2).map((i) => i.label)).toEqual(['Home', 'Tickets']);
    expect(NAV_ITEMS[0].path).toBe('/dashboard');
  });

  it('keeps four fixed bottom-bar slots, Tickets among them', () => {
    expect(BAR_PATHS).toEqual(['/dashboard', '/tickets', '/board', '/huddles']);
  });

  it('hides every destination when nothing is granted', () => {
    expect(visibleItems(canFn([]))).toEqual([]);
  });

  it('shows only the destinations whose module is granted', () => {
    const all = visibleItems(canFn(['stocktake', 'admin'])).map((i) => i.path);
    expect(all).toContain('/stocktake');
    expect(all).toContain('/admin');
    expect(all).not.toContain('/dashboard');
  });

  it('drops a module from the nav the moment it is hidden server-side', () => {
    const before = visibleItems(canFn(['stocktake'])).map((i) => i.path);
    expect(before).toContain('/stocktake');
    const after = visibleItems(canFn([])).map((i) => i.path);
    expect(after).not.toContain('/stocktake');
  });

  it('gates every nav item behind the same module and level its route is guarded with', () => {
    for (const item of NAV_ITEMS) {
      const guard = findGuard(item.path);
      expect(guard?.module).withContext(item.path).toBe(item.module);
      expect(guard?.level).withContext(item.path).toBe(item.level ?? 'view');
    }
  });

  it('picks the first visible destination, or none', () => {
    expect(firstVisiblePath(canFn(['leave']))).toBe('/leave');
    expect(firstVisiblePath(canFn(['home']))).toBe('/dashboard');
    expect(firstVisiblePath(canFn([]))).toBeNull();
  });

  it('strips query and fragment from a URL', () => {
    expect(pathOf('/tickets/explore?q=vpn&page=2')).toBe('/tickets/explore');
    expect(pathOf('/board#x')).toBe('/board');
    expect(pathOf('')).toBe('/');
  });

  it('matches a path and its children, not lookalike prefixes', () => {
    const tickets = NAV_ITEMS[1];
    expect(isActive(tickets, '/tickets')).toBeTrue();
    expect(isActive(tickets, '/tickets/brief')).toBeTrue();
    expect(isActive(tickets, '/ticketsx')).toBeFalse();
  });
});
