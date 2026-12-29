import { Routes } from '@angular/router';
import { ExclusionsStore } from './state/exclusions-store';
import { provideTicketsStore } from './state/tickets-store';
import { TicketsShellComponent } from './tickets-shell.component';

/** /tickets/* inside the app shell. */
export const TICKETS_ROUTES: Routes = [
  {
    path: '',
    component: TicketsShellComponent,
    providers: [...provideTicketsStore('shell'), ExclusionsStore], // one excluded-topics list for every page
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'brief' },
      {
        path: 'brief',
        loadComponent: () => import('./brief/brief.component').then((m) => m.BriefComponent),
      },
      {
        path: 'explore',
        loadComponent: () => import('./explore/explore.component').then((m) => m.ExploreComponent),
      },
      {
        path: 'trends',
        loadComponent: () => import('./trends/trends.component').then((m) => m.TrendsComponent),
      },
      {
        path: 'reports',
        loadComponent: () => import('./reports/reports.component').then((m) => m.ReportsComponent),
      },
      {
        path: 'settings',
        loadComponent: () => import('./settings/settings.component').then((m) => m.SettingsComponent),
      },
      { path: '**', redirectTo: 'brief' },
    ],
  },
];

/** /tickets/present, outside the app shell (declared before the shell route in app.routes). */
export const DECK_ROUTES: Routes = [
  {
    path: '',
    providers: provideTicketsStore('deck'),
    loadComponent: () => import('./present/deck.component').then((m) => m.DeckComponent),
  },
];
