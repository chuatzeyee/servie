import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { OrgLogoComponent } from '@app/core/org-logo.component';
import { OrgProfileService } from '@app/core/org-profile.service';
import { BrandComponent } from '@servie/pages/brand.component';

/** The signed-out pages' mark in Servie: takes the place of src/app/features/auth/gate-mark.component.ts. */
@Component({
  selector: 'app-gate-mark',
  standalone: true,
  imports: [BrandComponent, OrgLogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<servie-brand /><app-org-logo [alt]="org.profile().name" />`,
  styles: `:host { --logo-h: 28px; --brand-size: 24px; display: inline-flex; align-items: center; gap: 14px; }`,
})
export class GateMarkComponent {
  protected readonly org = inject(OrgProfileService);
}
