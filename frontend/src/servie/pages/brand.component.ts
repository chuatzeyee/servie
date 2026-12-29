import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Servie's mark, the bell on the desk and a second half that make an S, and its name. public/favicon.svg is the same drawing. */
@Component({
  selector: 'servie-brand',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="25" cy="5" r="4.6" /><path d="M1 33.2a24 24 0 0 1 48 0z" /><path d="M15 36.8h48a24 24 0 0 1-48 0z" />
    </svg>
    @if (named()) {<span>Servie</span>}
  `,
  styles: `
    :host { display: inline-flex; align-items: center; gap: 0.36em; color: var(--ink); font: 420 var(--brand-size, 27px) / 1 var(--font-display); letter-spacing: -0.01em; }
    svg { flex: none; width: 1.02em; height: 1.02em; fill: var(--duty-fill); }
  `,
})
export class BrandComponent {
  readonly named = input(true);
}
