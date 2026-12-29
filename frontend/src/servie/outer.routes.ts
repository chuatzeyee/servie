import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { keeper } from './session/keeper';

/** To the front page, which goes on to the page that was asked for once somebody has signed in. */
const signedIn: CanActivateFn = (_route, state) =>
  keeper().signedIn || inject(Router).createUrlTree(['/'], { queryParams: { next: state.url } });

/** The pages of nobody's organisation. */
export const OUTER_ROUTES: Routes = [
  { path: '', pathMatch: 'full', title: 'Servie, for IT support teams', loadComponent: () => import('./pages/front.page').then((m) => m.FrontPage) },
  {
    path: 'organisations',
    title: 'Your organisations | Servie',
    canActivate: [signedIn],
    loadComponent: () => import('./pages/organisations.page').then((m) => m.OrganisationsPage),
  },
  {
    path: 'register',
    title: 'Register an organisation | Servie',
    canActivate: [signedIn],
    loadComponent: () => import('./pages/register.page').then((m) => m.RegisterPage),
  },
  { path: 'terms', title: 'Terms | Servie', loadComponent: () => import('./pages/legal.page').then((m) => m.LegalPage), data: { document: 'terms' } },
  { path: 'privacy', title: 'Privacy notice | Servie', loadComponent: () => import('./pages/legal.page').then((m) => m.LegalPage), data: { document: 'privacy' } },
  { path: 'agreement', title: 'Data processing agreement | Servie', loadComponent: () => import('./pages/legal.page').then((m) => m.LegalPage), data: { document: 'agreement' } },
  { path: '**', redirectTo: '' },
];
