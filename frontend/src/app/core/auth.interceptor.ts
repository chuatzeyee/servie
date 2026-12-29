import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';

const TOKEN_KEY = 'svcland_token';

/**
 * Set on requests that carry their own Authorization instead of the session's: the session token is not added and a 401 does not send
 * the page to sign-in, because the page that sent it handles it.
 */
export const OWN_AUTH = new HttpContextToken<boolean>(() => false);

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.context.get(OWN_AUTH)) return next(req);
  const auth = inject(AuthService);
  const token = localStorage.getItem(TOKEN_KEY);
  const authed = token
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;
  return next(authed).pipe(
    catchError((err: HttpErrorResponse) => {
      // Guarded on the token this request was sent with (same idea as refresh()'s
      // requestedToken check): a burst of parallel requests all 401-ing together on an
      // expired "View as" token must only restore (or log out) once, from whichever
      // response is handled first -- by the time the rest arrive the token has already
      // changed, so they no-op instead of re-running handleSessionExpired() and undoing
      // the just-restored administrator's session.
      if (err.status === 401 && !req.url.includes('/auth/') && localStorage.getItem(TOKEN_KEY) === token) {
        // Falls back to the administrator's own session if this was a "View as" token expiring
        // mid-session; otherwise clears token + cached user + signal and sends to /login.
        auth.handleSessionExpired();
      }
      return throwError(() => err);
    }),
  );
};
