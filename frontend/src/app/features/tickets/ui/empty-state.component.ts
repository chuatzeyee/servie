import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Real empty state: what is missing, why, and projected actions to fix it. */
@Component({
  selector: 'tk-empty-state',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input here; strip the native attribute so the host shows no browser tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <div class="empty" role="status">
      <h3>{{ title() }}</h3>
      @if (text()) {<p>{{ text() }}</p>}
      <div class="actions"><ng-content /></div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .empty {
      display: flex; flex-direction: column; align-items: center; gap: var(--s2);
      padding: var(--s6) var(--s4); text-align: center;
      border: 1px dashed var(--line-strong); border-radius: var(--r3);
    }
    h3 { font-size: var(--t-h2, 17px); font-weight: 600; color: var(--ink); }
    p { margin: 0; max-width: 56ch; color: var(--ink-3); font-size: 15px; }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s2); margin-top: var(--s1); }
    .actions:empty { display: none; }
  `,
})
export class EmptyStateComponent {
  readonly title = input.required<string>();
  readonly text = input('');
}
