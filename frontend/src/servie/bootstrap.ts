import { bootstrapApplication } from '@angular/platform-browser';
import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';
import { AppComponent } from '@app/app.component';
import { appConfig } from '@app/app.config';
import { authInterceptor } from '@app/core/auth.interceptor';
import { OUTER_ROUTES } from './outer.routes';
import { providePlace, reloadBetweenPlaces } from './session/moves';
import { here } from './session/place';

/** In an organisation: the app itself, as the self-hosted edition has it. */
const inside: ApplicationConfig = { providers: [...appConfig.providers, providePlace()] };

/** Outside any: the front page, the choice of organisation, registering one, and the terms. */
const outside: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(OUTER_ROUTES),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideAnimations(),
    providePlace(),
  ],
};

export function run(): void {
  reloadBetweenPlaces();
  bootstrapApplication(AppComponent, here().address === null ? outside : inside).catch((error: unknown) => console.error(error));
}
