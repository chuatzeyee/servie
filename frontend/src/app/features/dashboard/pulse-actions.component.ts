import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFileText, lucideMail, lucidePlay } from '@ng-icons/lucide';
import { HomeLinks } from './pulse-model';

/**
 * What you do with the week, as three quiet text links that each land on exactly that week.
 * Present is the one in orange; narrow screens shorten the labels (the accessible names stay whole).
 */
@Component({
  selector: 'app-pulse-actions',
  standalone: true,
  imports: [RouterLink, NgIcon],
  providers: [provideIcons({ lucideFileText, lucideMail, lucidePlay })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="acts" aria-label="This week">
      <a class="act primary press" routerLink="/tickets/present" [queryParams]="links().present" aria-label="Present this week">
        <ng-icon name="lucidePlay" size="16" aria-hidden="true" /><span class="long">Present this week</span><span class="short">Present</span>
      </a>
      <a class="act press" routerLink="/tickets/brief" [queryParams]="links().brief" aria-label="Open Brief">
        <ng-icon name="lucideFileText" size="16" aria-hidden="true" /><span class="long">Open Brief</span><span class="short">Brief</span>
      </a>
      <a class="act press" routerLink="/tickets/reports" [queryParams]="links().report" aria-label="Weekly report">
        <ng-icon name="lucideMail" size="16" aria-hidden="true" /><span class="long">Weekly report</span><span class="short">Report</span>
      </a>
    </nav>
  `,
  styles: `
    :host { display: block; container: acts / inline-size; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s1) var(--s5); }
    .act {
      display: inline-flex; align-items: center; gap: var(--s2); min-height: 36px;
      color: var(--ink-2); font-size: var(--t-body); line-height: 1.5; white-space: nowrap;
      transition: color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .act ng-icon { flex: none; color: var(--ink-3); transition: color var(--dur-1) var(--ease-out), transform var(--dur-2) var(--ease-key); }
    .act.primary, .act.primary ng-icon { color: var(--duty); }
    .act:focus-visible { border-radius: var(--r1); }
    .short { display: none; }
    @media (hover: hover) {
      .act:hover, .act:hover ng-icon { color: var(--ink); }
      .act.primary:hover, .act.primary:hover ng-icon { color: var(--duty-hover); }
      .act:hover ng-icon { transform: scale(1.1); }
    }
    @media (pointer: coarse) { .act { min-height: 44px; } }
    @container acts (max-width: 440px) {
      .acts { column-gap: var(--s4); }
      .long { display: none; }
      .short { display: inline; }
    }
  `,
})
export class PulseActionsComponent {
  readonly links = input.required<HomeLinks>();
}
