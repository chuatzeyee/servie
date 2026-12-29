import { HttpContextToken, HttpErrorResponse, HttpHandlerFn, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, retry, switchMap, throwError, timer } from 'rxjs';
import { Unreachable } from '@servie/session/keeper';
import { here } from '@servie/session/place';
import { functionUrl } from '@servie/session/project';
import { refusalOf } from '@servie/session/refusal';
import { AuthService } from '@app/core/auth.service';

/* Servie: takes the place of src/app/core/auth.interceptor.ts. It sends /api/... to the function, with the
   Google session's token and the address of the organisation that the page is in. */

export const OWN_AUTH = new HttpContextToken<boolean>(() => false);

/** What nobody signs in for: a token that has run out must not stop it. The same address may be both, as the
 * request form's (POST) and the team's inbox (GET) are. */
const PUBLIC: ReadonlySet<string> = new Set(['GET /api/profile', 'GET /api/health', 'POST /api/intake']);

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const auth = inject(AuthService);
  const open = PUBLIC.has(`${req.method} ${req.url}`);
  const send = (token: string | null) => next(addressed(req, token)).pipe(retry({ delay: (error, tries) => again(req, error, tries) }));
  if (open) return send(null);

  return from(auth.requestToken()).pipe(
    catchError((error: unknown) => throwError(() => noAnswer(error, req))),
    switchMap((token) =>
      send(token).pipe(
        catchError((error: HttpErrorResponse) => {
          // the token may have run out on the way: once more with a new one
          if (error.status !== 401 || refusalOf(error)?.kind !== 'signed-out' || !token) return throwError(() => error);
          return from(auth.renewedToken(token)).pipe(
            catchError((failure: unknown) => throwError(() => noAnswer(failure, req))),
            switchMap((renewed) => (renewed && renewed !== token ? send(renewed) : throwError(() => error))),
          );
        }),
        catchError((error: HttpErrorResponse) => {
          const refusal = refusalOf(error);
          // before anybody is let in, whoever asked (AuthService.refresh, the front pages) shows it
          if (refusal && auth.user()) auth.refused(refusal);
          return throwError(() => error);
        }),
      ),
    ),
  );
};

/** What may be sent again besides everything that only reads: it goes on, or says the same once more. */
const REPEATABLE = /^\/api\/tickets\/(reclassify|rules\/preview|ai-classify)$/;
const WAITS_MS = [600, 2_500];

/** When the gateway answered for a worker whose time was up (a 546), or the answer was lost, nothing was kept or
 * nobody knows: a request that can do no harm twice is sent again, twice at most. */
function again(req: HttpRequest<unknown>, error: HttpErrorResponse, tries: number) {
  const harmless = req.method === 'GET' || (req.method === 'POST' && REPEATABLE.test(req.url));
  const unanswered = (error.status === 0 && navigator.onLine) || (error.status >= 502 && typeof error.error?.detail !== 'string');
  return harmless && unanswered && tries <= WAITS_MS.length ? timer(WAITS_MS[tries - 1]) : throwError(() => error);
}

function addressed(req: HttpRequest<unknown>, token: string | null): Parameters<HttpHandlerFn>[0] {
  const { address } = here();
  return req.clone({
    url: `${functionUrl()}${req.url}`,
    setHeaders: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(address ? { 'X-Servie-Org': address } : {}) },
  });
}

/** The sign-in server gave no answer: to the pages, that is no connection, and nobody is signed out. */
const noAnswer = (error: unknown, req: HttpRequest<unknown>): unknown =>
  error instanceof Unreachable ? new HttpErrorResponse({ status: 0, statusText: 'No answer', url: req.url }) : error;
