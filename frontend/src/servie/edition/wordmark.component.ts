import { ChangeDetectionStrategy, Component } from '@angular/core';
import { OrgLogoComponent } from '@app/core/org-logo.component';
import { BrandComponent } from '@servie/pages/brand.component';

/** The top of the sidebar in Servie: takes the place of src/app/layout/wordmark.component.ts. */
@Component({
  selector: 'app-wordmark',
  standalone: true,
  imports: [BrandComponent, OrgLogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<servie-brand aria-hidden="true" /><app-org-logo />`,
  styles: `:host { display: contents; }`,
})
export class WordmarkComponent {}
