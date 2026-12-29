import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { OrgLogoComponent } from '../../core/org-logo.component';
import { OrgProfileService } from '../../core/org-profile.service';

/** The signed-out pages' brand mark: the organisation's logo, when it has one, before the product name. */
@Component({
  selector: 'app-gate-mark',
  standalone: true,
  imports: [OrgLogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-org-logo [alt]="name()" /><span>SVCLand</span>`,
  styles: `
    :host { --logo-h: 32px; display: inline-flex; align-items: center; gap: 12px; }
    span { font-family: var(--font-mono); font-size: 28px; font-weight: 700; letter-spacing: 0.02em; background: var(--volt); -webkit-background-clip: text; background-clip: text; color: transparent; }
  `,
})
export class GateMarkComponent {
  private readonly org = inject(OrgProfileService);
  protected readonly name = (): string => this.org.profile().name;
}
