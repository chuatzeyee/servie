import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { OrgProfileService } from './org-profile.service';
import { ThemeService } from './theme.service';

/** The organisation's logo at the height its host is given (--logo-h); nothing when there is none or it does not load. */
@Component({
  selector: 'app-org-logo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (org.profile().has_logo && url() !== failed()) {
      <img [src]="url()" [alt]="alt()" (error)="failed.set(url())" />
    }
  `,
  styles: `
    :host { display: contents; }
    img { flex: none; height: var(--logo-h, 24px); width: auto; max-width: calc(var(--logo-h, 24px) * 4); object-fit: contain; }
  `,
})
export class OrgLogoComponent {
  protected readonly org = inject(OrgProfileService);
  private readonly theme = inject(ThemeService).theme;
  protected readonly url = computed(() => this.org.logoUrl(this.theme()));
  protected readonly failed = signal('');
  readonly alt = input('');
}
