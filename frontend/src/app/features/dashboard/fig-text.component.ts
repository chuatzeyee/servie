import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Run } from './text-runs';

/**
 * Inline text whose stat figures use the app's figure face (IBM Plex Mono 600, tabular figures) while the
 * words keep the surrounding font, size and colour.
 */
@Component({
  selector: 'app-fig-text',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (r of text(); track $index) {<span [class.fig]="r.fig">{{ r.text }}</span>}`,
  styles: `
    :host { display: inline; }
    .fig { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 0; }
  `,
})
export class FigTextComponent {
  readonly text = input.required<readonly Run[]>();
}
