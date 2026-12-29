import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { OrgProfileService } from './org-profile.service';

/** For the signed-out pages: a new installation is set up first. */
export const setupFirstGuard: CanActivateFn = () =>
  !inject(OrgProfileService).profile().setup_needed || inject(Router).createUrlTree(['/setup']);

/** For the setup page: there is none once somebody has an account. */
export const setupNeededGuard: CanActivateFn = () =>
  inject(OrgProfileService).profile().setup_needed || inject(Router).createUrlTree(['/']);
