import { Component, effect, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { OrgProfileService } from './core/org-profile.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class AppComponent {
  constructor() {
    const org = inject(OrgProfileService);
    const router = inject(Router);
    // a browser that knew an earlier installation here opens before the server has said it is new
    effect(() => {
      if (org.profile().setup_needed) void router.navigateByUrl('/setup');
    });
  }
}
