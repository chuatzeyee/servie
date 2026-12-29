import { ChangeDetectionStrategy, Component } from '@angular/core';
import { OrgLogoComponent } from '../core/org-logo.component';
import { ScrambleDirective } from '../core/scramble.directive';

/** The top of the sidebar: the organisation's logo and the product's name. Servie has a file of its own for this. */
@Component({
  selector: 'app-wordmark',
  standalone: true,
  imports: [OrgLogoComponent, ScrambleDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-org-logo /><span appScramble aria-hidden="true">SVCLand</span>`,
  styles: `
    :host { display: contents; }
    /* the wordmark is the one place the crimson-to-orange sweep shows */
    span { background: var(--volt); -webkit-background-clip: text; background-clip: text; color: transparent; }
  `,
})
export class WordmarkComponent {}
