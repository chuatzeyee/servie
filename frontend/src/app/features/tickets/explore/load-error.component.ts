import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideRotateCw } from '@ng-icons/lucide';

/** One error look for Explore and Reports: icon, short title, message, small Retry. */
@Component({
  selector: 'app-load-error',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideCircleAlert, lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input here; strip the native attribute so the host shows no browser tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <div class="err" role="alert" [class.compact]="compact()">
      <ng-icon name="lucideCircleAlert" size="18" class="icon" aria-hidden="true" />
      <div class="text">
        <p class="title">{{ title() }}</p>
        @if (message()) {<p class="msg">{{ message() }}</p>}
      </div>
      <button type="button" class="btn btn-sm retry" (click)="retry.emit()">
        <ng-icon name="lucideRotateCw" size="14" aria-hidden="true" />Retry
      </button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .err {
      display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: center; gap: var(--s1) var(--s3);
      padding: var(--s3) var(--s4); border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent);
      border-radius: var(--r3); background: var(--danger-tint); box-shadow: var(--neu-raised);
    }
    .icon { color: var(--danger); align-self: start; margin-top: 1px; }
    .title { margin: 0; color: var(--ink); font-size: var(--t-small); font-weight: 600; line-height: 1.4; }
    .msg { margin: 2px 0 0; color: var(--ink-2); font-size: var(--t-small); line-height: 1.45; }
    .retry { gap: var(--s1); }
    /* narrow columns: the button drops under the message instead of squeezing it */
    .compact { grid-template-columns: 18px minmax(0, 1fr); }
    .compact .retry { grid-column: 2; justify-self: start; }
    @container (max-width: 420px) { .err { grid-template-columns: 18px minmax(0, 1fr); } .retry { grid-column: 2; justify-self: start; } }
  `,
})
export class LoadErrorComponent {
  readonly title = input.required<string>();
  readonly message = input('');
  /** Stack the Retry button under the text (narrow side columns). */
  readonly compact = input(false);
  readonly retry = output<void>();
}
