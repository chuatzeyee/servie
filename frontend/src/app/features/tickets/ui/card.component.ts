import { ChangeDetectionStrategy, Component, input } from '@angular/core';

let nextId = 0;

/** Section card shared by Brief and Trends: title, optional subtitle, actions slot (`[card-actions]`) and body. */
@Component({
  selector: 'tk-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; strip the native attribute so the card shows no browser tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <section class="card" [attr.aria-labelledby]="headingId">
      <header>
        <div class="titles">
          <h2 [id]="headingId">{{ title() }}</h2>
          @if (sub()) {<p class="sub">{{ sub() }}</p>}
        </div>
        <div class="actions"><ng-content select="[card-actions]" /></div>
      </header>
      <ng-content />
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; container-type: inline-size; }
    .card {
      display: flex; flex-direction: column; gap: var(--s4); height: 100%; padding: var(--ta-pad);
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3);
    }
    header { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s2) var(--s3); min-height: var(--ta-ctl-h); }
    .titles { flex: 1 1 auto; min-width: 0; }
    h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; }
    .sub { margin: 4px 0 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.4; max-width: 72ch; }
    .actions { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s2); max-width: 100%; }
    .actions:empty { display: none; }
    /* narrow cards (phones): actions drop under the title instead of squeezing it */
    @container (max-width: 440px) {
      .card { padding: 16px; gap: var(--s3); }
      header { flex-wrap: wrap; }
      .actions { flex: 1 1 100%; justify-content: flex-start; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .card { animation: card-in var(--dur-3) var(--ease-out) backwards; animation-delay: calc(min(var(--i, 0), 8) * 45ms); }
    }
    @keyframes card-in { from { opacity: 0; transform: translateY(8px); } }
  `,
})
export class CardComponent {
  readonly title = input.required<string>();
  readonly sub = input('');
  protected readonly headingId = `tk-card-${nextId++}`;
}
