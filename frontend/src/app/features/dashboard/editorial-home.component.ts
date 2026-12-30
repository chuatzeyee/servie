import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';
import { ChangedListComponent } from './changed-list.component';
import { HomePulseStore } from './home-pulse.store';
import { TeamStatusComponent } from './team-status.component';
import { TicketPulseComponent } from './ticket-pulse.component';

/**
 * rise: first visit this session (staggered blocks, the total counting up, bars growing, rows fading in);
 * fade: coming back to Home (one short fade, figures settled); none: switched in (the switch crossfades it).
 */
export type Entrance = 'rise' | 'fade' | 'none';

/**
 * Home in Editorial mode: the week's summary on the left and What changed on the right (about twice as
 * wide as it), then Team, each in its own card as in Glance. One column on narrow screens, summary first.
 */
@Component({
  selector: 'app-home-editorial',
  standalone: true,
  imports: [RouterLink, NgIcon, TicketPulseComponent, ChangedListComponent, TeamStatusComponent],
  providers: [provideIcons({ lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-entrance]': 'entrance()' },
  template: `
    @if (store.showTickets()) {
      @if (store.notice(); as n) {
        <p class="notice enter" style="--i: 1" role="status">
          <ng-icon name="lucideTriangleAlert" size="16" aria-hidden="true" />
          <span>{{ n }} <a class="up" routerLink="/tickets/settings" [queryParams]="uploadParams">Upload export</a></span>
        </p>
      }
      <div class="row" [class.solo]="!withChanges()">
        <app-ticket-pulse class="summary" [animate]="animate()" />
        @if (withChanges()) {<app-changed-list class="changes enter" style="--i: 4" [animate]="animate()" />}
      </div>
    }
    @if (store.showTeam()) {
      <div class="lower enter" style="--i: 5" [class.alone]="!store.showTickets()"><app-team-status /></div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; container: editorial / inline-size; }
    p { margin: 0; }
    .notice {
      display: flex; align-items: flex-start; gap: var(--s2); margin-bottom: var(--s4);
      color: var(--ink); font-size: var(--t-body); line-height: 1.5;
    }
    .notice ng-icon { flex: none; margin-top: 3px; color: var(--warn); }
    .up { margin-left: var(--s1); color: var(--duty); white-space: nowrap; transition: color var(--dur-1) var(--ease-out); }
    .row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--g-gap, 20px); align-items: stretch; }
    .row.solo { grid-template-columns: minmax(0, 1fr); }
    /* the same card as Glance's: a raised console panel, hairline bezel, one padding on all sides */
    .summary, .changes, .lower {
      min-width: 0; padding: var(--g-pad, 24px); background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3);
      box-shadow: var(--neu-raised);
      transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .lower { margin-top: var(--g-gap, 20px); }
    .lower.alone { margin-top: 0; }
    @media (hover: hover) {
      .up:hover { color: var(--duty-hover); }
      .summary:hover, .changes:hover, .lower:hover { border-color: var(--line-strong); box-shadow: var(--neu-raised-hover); }
    }
    @container editorial (max-width: 880px) { .row { grid-template-columns: minmax(0, 1fr); } }
    @container editorial (max-width: 560px) { .row, .lower { --g-gap: 14px; --g-pad: 16px; } }
    /* entrance: rise and stagger on the first visit, a short fade on return, nothing extra when switched in */
    :host ::ng-deep .enter { animation-delay: calc(var(--i, 0) * 30ms); }
    :host([data-entrance='fade']) ::ng-deep .enter { animation: enter-fade 200ms var(--ease-out) backwards; }
    :host([data-entrance='none']) ::ng-deep .enter { animation: none; }
  `,
})
export class EditorialHomeComponent {
  protected readonly store = inject(HomePulseStore);
  readonly entrance = input<Entrance>('rise');
  /** Only the first visit animates inside the blocks; a return or a switch shows the week settled. */
  protected readonly animate = computed(() => this.entrance() === 'rise');

  protected readonly uploadParams = { section: 'sources' };
  /** What changed only makes sense with a week of tickets (or while it loads); otherwise the summary spans the row. */
  protected readonly withChanges = computed(() => ['loading', 'ready'].includes(this.store.state()));
}
