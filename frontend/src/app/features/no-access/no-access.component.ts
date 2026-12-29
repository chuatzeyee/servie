import { Component, inject } from '@angular/core';
import { BRAND } from '../../core/edition';
import { OrgProfileService } from '../../core/org-profile.service';

@Component({
  selector: 'app-no-access',
  standalone: true,
  template: `
    <div class="wrap">
      <p class="msg">You don't have access to any part of {{ brand }} yet. Ask {{ org.words().access_contact }}.</p>
    </div>
  `,
  styles: [`
    .wrap { display: flex; align-items: center; justify-content: center; min-height: 60vh; padding: 24px; }
    .msg { color: var(--ink-3); font-size: 15px; overflow-wrap: anywhere; text-align: center; max-width: 32em; }
  `],
})
export class NoAccessComponent {
  protected readonly brand = BRAND;
  protected readonly org = inject(OrgProfileService);
}
