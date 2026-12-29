import { Routes } from '@angular/router';

/* Takes the place of src/app/entry.routes.ts: in Servie one page lets people in, or says why not. */

export const ENTRY_ROUTES: Routes = [
  { path: 'login', title: 'Sign in | Servie', loadComponent: () => import('@servie/pages/entry.page').then((m) => m.EntryPage) },
];
export const ENTRY_PAGES: Routes = [];
