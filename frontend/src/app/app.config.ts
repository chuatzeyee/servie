import { APP_INITIALIZER, ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';

import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { AuthService } from './core/auth.service';
import { initAccess } from './core/init-access';
import { OrgProfileService, initOrgProfile } from './core/org-profile.service';

// This project is on Angular 18.2, which doesn't have provideAppInitializer (added in
// v19); APP_INITIALIZER is the equivalent classic DI token. Upgrade when Angular is bumped.

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideAnimations(),
    { provide: APP_INITIALIZER, useFactory: initAccess, deps: [AuthService], multi: true },
    { provide: APP_INITIALIZER, useFactory: initOrgProfile, deps: [OrgProfileService], multi: true },
  ],
};
