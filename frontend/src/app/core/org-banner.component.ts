import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { OrgProfileService } from './org-profile.service';

/**
 * The organisation's own banner, when Admin has set one: at the top of the app's pages and of the
 * signed-out ones, where people type too. Full-screen pages go without it.
 */
@Component({
  selector: 'app-org-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (text(); as t) {
      <div class="org-banner" role="note">{{ t }}</div>
    }
  `,
  styles: `
    /* it stays in view on a signed-out page long enough to scroll */
    :host { display: block; flex: none; position: sticky; top: 0; z-index: 1; }
    .org-banner {
      padding: 4px max(var(--s4), env(safe-area-inset-left, 0px));
      border-bottom: 1px solid var(--line); background: var(--well); color: var(--ink-2);
      font-family: var(--font-mono); font-size: 12px; font-weight: 600; letter-spacing: 0.08em; line-height: 1.5;
      text-align: center; overflow-wrap: anywhere;
    }
  `,
})
export class OrgBannerComponent {
  private readonly org = inject(OrgProfileService);
  protected readonly text = computed(() => this.org.profile().banner);
}
