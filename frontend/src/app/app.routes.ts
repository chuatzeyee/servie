import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { accessGuard, authGuard } from './core/auth.guard';
import { AuthService } from './core/auth.service';
import { BRAND } from './core/edition';
import { setupFirstGuard } from './core/setup.guard';
import { ENTRY_PAGES, ENTRY_ROUTES } from './entry.routes';
import { firstVisiblePath } from './layout/nav-items';
import { OPTIONAL_PAGES, OPTIONAL_ROUTES } from './optional.routes';

/** Browser tab and home-screen title: 'Board | SVCLand', or with the edition's own name. */
const title = (page: string): string => `${page} | ${BRAND}`;

/** Where '' and unmatched paths land: the first destination the signed-in user can view, or
 * /no-access if there isn't one. Avoids redirecting into a route the user is then denied from
 * (and redirected out of again). Runs in an injection context, same as a guard. */
const landingRedirect = (): string => {
  const auth = inject(AuthService);
  return firstVisiblePath((m, level) => auth.can(m, level)) ?? '/no-access';
};

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: landingRedirect },
  ...ENTRY_ROUTES,
  {
    path: 'request',
    title: title('Request support'),
    canActivate: [setupFirstGuard],
    loadComponent: () =>
      import('./features/requests/request-form.component').then((m) => m.RequestFormComponent),
  },
  {
    path: 'tickets/present',
    title: title('Present tickets'),
    canActivate: [authGuard, accessGuard('tickets')],
    loadChildren: () =>
      import('./features/tickets/tickets.routes').then((m) => m.DECK_ROUTES),
  },
  ...OPTIONAL_ROUTES,
  {
    path: 'huddles/:id/present',
    title: title('Huddle'),
    canActivate: [authGuard, accessGuard('huddles')],
    loadComponent: () =>
      import('./features/huddle/present.component').then((m) => m.PresentComponent),
  },
  {
    path: '',
    loadComponent: () => import('./layout/shell.component').then((m) => m.ShellComponent),
    canActivate: [authGuard],
    children: [
      {
        path: 'dashboard',
        title: title('Home'),
        canActivate: [accessGuard('home')],
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'board',
        title: title('Board'),
        canActivate: [accessGuard('tasks')],
        loadComponent: () =>
          import('./features/board/board.component').then((m) => m.BoardComponent),
      },
      {
        path: 'timeline',
        title: title('Timeline'),
        canActivate: [accessGuard('tasks')],
        loadComponent: () =>
          import('./features/timeline/timeline.component').then((m) => m.TimelineComponent),
      },
      {
        path: 'workload',
        title: title('Workload'),
        canActivate: [accessGuard('workload')],
        loadComponent: () =>
          import('./features/workload/workload.component').then((m) => m.WorkloadComponent),
      },
      {
        path: 'table',
        title: title('Table'),
        canActivate: [accessGuard('tasks')],
        loadComponent: () =>
          import('./features/table/table.component').then((m) => m.TableComponent),
      },
      {
        path: 'requests',
        title: title('Requests'),
        canActivate: [accessGuard('requests')],
        loadComponent: () =>
          import('./features/requests/request-inbox.component').then(
            (m) => m.RequestInboxComponent,
          ),
      },
      {
        path: 'inventory',
        title: title('Inventory'),
        canActivate: [accessGuard('inventory')],
        loadComponent: () =>
          import('./features/inventory/inventory.component').then((m) => m.InventoryComponent),
      },
      {
        path: 'stocktake',
        title: title('Stocktake'),
        canActivate: [accessGuard('stocktake')],
        loadComponent: () =>
          import('./features/stocktake/stocktake.component').then((m) => m.StocktakeComponent),
      },
      {
        path: 'leave',
        title: title('Leave'),
        canActivate: [accessGuard('leave')],
        loadComponent: () =>
          import('./features/leave/leave.component').then((m) => m.LeaveComponent),
      },
      {
        path: 'tickets',
        title: title('Tickets'),
        canActivate: [accessGuard('tickets')],
        loadChildren: () =>
          import('./features/tickets/tickets.routes').then((m) => m.TICKETS_ROUTES),
      },
      {
        path: 'ask',
        title: title('IT help'),
        canActivate: [accessGuard('ask')],
        loadComponent: () => import('./features/ask/ask.component').then((m) => m.AskComponent),
      },
      {
        path: 'huddles',
        title: title('Huddles'),
        canActivate: [accessGuard('huddles')],
        loadComponent: () =>
          import('./features/huddle/huddle-list.component').then((m) => m.HuddleListComponent),
      },
      ...ENTRY_PAGES,
      ...OPTIONAL_PAGES,
      {
        path: 'admin',
        title: title('Admin'),
        canActivate: [accessGuard('admin', 'manage')],
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
      },
      {
        // reachable only when signed in (child of the authGuard'd shell); never itself gated, or
        // a user with no access at all would have nowhere to land
        path: 'no-access',
        title: title('No access'),
        loadComponent: () =>
          import('./features/no-access/no-access.component').then((m) => m.NoAccessComponent),
      },
    ],
  },
  { path: '**', redirectTo: landingRedirect },
];
