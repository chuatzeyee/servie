import { Routes } from '@angular/router';
import { accessGuard, authGuard } from './core/auth.guard';
import { BRAND } from './core/edition';
import { setupFirstGuard, setupNeededGuard } from './core/setup.guard';

/* How somebody gets in: setting up, signing in and asking for an account. Servie has a file of its own
   for this (src/servie/edition/entry.routes.ts). */

const title = (page: string): string => `${page} | ${BRAND}`;

export const ENTRY_ROUTES: Routes = [
  {
    // a new installation's first administrator; gone once somebody has an account
    path: 'setup',
    title: title('Set up'),
    canActivate: [setupNeededGuard],
    loadComponent: () => import('./features/setup/setup.component').then((m) => m.SetupComponent),
  },
  {
    path: 'login',
    title: title('Sign in'),
    canActivate: [setupFirstGuard],
    loadComponent: () => import('./features/auth/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'register',
    title: title('Request an account'),
    canActivate: [setupFirstGuard],
    loadComponent: () => import('./features/auth/register.component').then((m) => m.RegisterComponent),
  },
];

/** Pages inside the shell that only this edition has. */
export const ENTRY_PAGES: Routes = [
  {
    // opened by the Send to SVCLand bookmark from a ServiceNow tab; uploads what it is sent
    path: 'import/servicenow',
    title: title('Import from ServiceNow'),
    canActivate: [authGuard, accessGuard('tickets')],
    loadComponent: () =>
      import('./features/tickets/import/servicenow-import.component').then((m) => m.ServiceNowImportComponent),
  },
];
