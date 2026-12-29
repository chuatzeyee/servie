import { AccessLevel, ModuleKey } from '../core/models';
import {
  lucideBoxes,
  lucideChartGantt,
  lucideClipboardCheck,
  lucideHouse,
  lucideInbox,
  lucideKanban,
  lucideMessageCircleQuestion,
  lucidePlane,
  lucidePresentation,
  lucideShieldCheck,
  lucideTable,
  lucideTicket,
  lucideUsers,
} from '@ng-icons/lucide';
import { OPTIONAL_ASSETS_NAV, OPTIONAL_NAV_ICONS, OPTIONAL_TEAM_NAV } from './optional.nav';

/** Every destination in the app, in sidebar order. Shared by the sidebar, bottom bar and More sheet. */
export interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly icon: string;
  /** sidebar section; '' is the unlabelled top block (Home, Tickets, IT help) */
  readonly group: '' | 'Plan' | 'Assets' | 'Team';
  /** the module that gates this destination's route; same key accessGuard() is given in app.routes.ts */
  readonly module: ModuleKey;
  /** the level accessGuard() requires for this route; defaults to 'view' when omitted */
  readonly level?: AccessLevel;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: '/dashboard', label: 'Home', icon: 'lucideHouse', group: '', module: 'home' },
  { path: '/tickets', label: 'Tickets', icon: 'lucideTicket', group: '', module: 'tickets' },
  { path: '/ask', label: 'IT help', icon: 'lucideMessageCircleQuestion', group: '', module: 'ask' },
  { path: '/board', label: 'Board', icon: 'lucideKanban', group: 'Plan', module: 'tasks' },
  { path: '/timeline', label: 'Timeline', icon: 'lucideChartGantt', group: 'Plan', module: 'tasks' },
  { path: '/workload', label: 'Workload', icon: 'lucideUsers', group: 'Plan', module: 'workload' },
  { path: '/table', label: 'Table', icon: 'lucideTable', group: 'Plan', module: 'tasks' },
  { path: '/inventory', label: 'Inventory', icon: 'lucideBoxes', group: 'Assets', module: 'inventory' },
  { path: '/stocktake', label: 'Stocktake', icon: 'lucideClipboardCheck', group: 'Assets', module: 'stocktake' },
  ...OPTIONAL_ASSETS_NAV,
  { path: '/huddles', label: 'Huddles', icon: 'lucidePresentation', group: 'Team', module: 'huddles' },
  { path: '/leave', label: 'Leave', icon: 'lucidePlane', group: 'Team', module: 'leave' },
  { path: '/requests', label: 'Requests', icon: 'lucideInbox', group: 'Team', module: 'requests' },
  ...OPTIONAL_TEAM_NAV,
  { path: '/admin', label: 'Admin', icon: 'lucideShieldCheck', group: 'Team', module: 'admin', level: 'manage' },
];

/** The four fixed slots of the phone bottom bar; everything else lives in the More sheet. */
export const BAR_PATHS: readonly string[] = ['/dashboard', '/tickets', '/board', '/huddles'];

export const NAV_ICONS = {
  ...OPTIONAL_NAV_ICONS,
  lucideHouse,
  lucideTicket,
  lucideKanban,
  lucideMessageCircleQuestion,
  lucideChartGantt,
  lucideUsers,
  lucideTable,
  lucideBoxes,
  lucideClipboardCheck,
  lucidePresentation,
  lucidePlane,
  lucideInbox,
  lucideShieldCheck,
};

export function visibleItems(can: (module: ModuleKey, level?: AccessLevel) => boolean): NavItem[] {
  return NAV_ITEMS.filter((i) => can(i.module, i.level ?? 'view'));
}

/** The first nav destination (in sidebar order) the user can view, or null if none. Used to land
 * denied/root navigations somewhere useful instead of bouncing back through a guarded route.
 * `exclude`, when given, skips that one path even if it would otherwise qualify — belt and
 * braces against ever redirecting back to the very route that was just denied. */
export function firstVisiblePath(
  can: (module: ModuleKey, level?: AccessLevel) => boolean,
  exclude?: string,
): string | null {
  return visibleItems(can).find((i) => i.path !== exclude)?.path ?? null;
}

/** URL without query string or fragment. */
export function pathOf(url: string): string {
  return url.split(/[?#]/)[0] || '/';
}

export function isActive(item: NavItem, path: string): boolean {
  return path === item.path || path.startsWith(`${item.path}/`);
}
