import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSparkles } from '@ng-icons/lucide';

/** Recommended actions from the AI summary on the Takeaways slide, labelled as AI-written. */
@Component({
  selector: 'app-deck-actions',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="deck-actions-title">
      <h3 id="deck-actions-title"><ng-icon name="lucideSparkles" size="20" aria-hidden="true" />Recommended actions
        <span class="src">from the AI summary</span></h3>
      <ol>
        @for (a of actions(); track $index) {<li [style.--k]="$index"><span class="n" aria-hidden="true">{{ $index + 1 }}</span>{{ a }}</li>}
      </ol>
    </section>
  `,
  styles: `
    :host { display: block; }
    h3 {
      display: flex; align-items: center; gap: 10px; margin: 0 0 clamp(8px, 1.6vh, 16px);
      color: var(--ink-2); font-size: clamp(16px, 1.3vw, 22px); font-weight: 600;
    }
    h3 ng-icon { color: var(--duty); }
    .src { color: var(--ink-3); font-weight: 500; }
    ol { display: grid; gap: clamp(6px, 1.2vh, 12px); margin: 0; padding: 0; list-style: none; }
    li {
      display: flex; align-items: baseline; gap: clamp(14px, 1.4vw, 24px); padding-inline: clamp(12px, 1.2vw, 20px); color: var(--ink);
      font-size: clamp(20px, 1.7vw, 30px); line-height: 1.3; text-wrap: pretty;
    }
    .n {
      flex: none; width: clamp(44px, 3.4vw, 60px); text-align: center; color: var(--ink-3);
      font-family: var(--font-mono); font-weight: 600;
    }
    @media (prefers-reduced-motion: no-preference) {
      li { animation: act-in 360ms var(--ease-out, ease-out) both; animation-delay: calc(160ms + var(--k, 0) * 70ms); }
    }
    @keyframes act-in { from { opacity: 0; transform: translateY(8px); } }
    @media (max-width: 640px) {
      h3 { flex-wrap: wrap; font-size: 15px; }
      li { padding-inline: 0; gap: 12px; font-size: 18px; }
      .n { width: 28px; }
    }
  `,
})
export class DeckActionsComponent {
  readonly actions = input.required<string[]>();
}
