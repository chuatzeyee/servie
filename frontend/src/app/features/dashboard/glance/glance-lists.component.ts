import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HomePulseStore } from '../home-pulse.store';
import { homeLinks, weekName } from '../pulse-model';
import { LIST_ROWS, changeRows, topicRows } from './glance-model';

let nextId = 0;

/**
 * What changed (risers, the new topic, the faller) and Top topics: one line per row, each opening Explore
 * on that topic. Both cards hold at most four rows, so they always match in height. Top topics leaves out the
 * topics What changed already lists, so no topic and no figure appears twice.
 */
@Component({
  selector: 'app-glance-lists',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="lists" [class.busy]="store.refreshing()">
      <section class="card" style="--i: 0" [attr.aria-labelledby]="id + 'chg'">
        <header class="card-h"><h2 [id]="id + 'chg'">What changed</h2></header>
        @if (store.insight(); as d) {
          @if (d.totals.total === 0) {<p class="none">No tickets in {{ weekLabel() }}.</p>}
          @else {
            <div class="rows">
              @for (r of changes(); track r.topic; let i = $index) {
                <a class="row" [style.--i]="i" routerLink="/tickets/explore" [queryParams]="r.params" [attr.aria-label]="r.aria">
                  <span class="r-name">{{ r.topic }}</span>
                  <span class="r-num">{{ r.count }}</span>
                  <span class="r-chg" [class.word]="r.word" [attr.data-tone]="r.tone">{{ r.text }}</span>
                </a>
              } @empty {<p class="none">No big moves against {{ prevLabel() }}.</p>}
            </div>
          }
        } @else {
          <div class="rows" aria-hidden="true">@for (i of rowSlots; track i) {<span class="row sk-row"><i class="sk"></i></span>}</div>
        }
      </section>

      <section class="card" style="--i: 1" [attr.aria-labelledby]="id + 'top'">
        <header class="card-h">
          <h2 [id]="id + 'top'">Top topics</h2>
          @if (exploreLink(); as l) {<a class="more" routerLink="/tickets/explore" [queryParams]="l">All topics</a>}
        </header>
        @if (store.insight(); as d) {
          @if (topics().length) {
            <div class="rows">
              @for (r of topics(); track r.label; let i = $index) {
                <a class="row topic" [style.--i]="i" routerLink="/tickets/explore" [queryParams]="r.params" [attr.aria-label]="r.aria">
                  <span class="r-name">{{ r.label }}</span>
                  <span class="r-bar" aria-hidden="true"><i [style.width.%]="r.width"></i></span>
                  <span class="r-num">{{ r.count }}</span>
                </a>
              }
            </div>
          } @else if (d.totals.total === 0) {<p class="none">No tickets in {{ weekLabel() }}.</p>}
          @else {<p class="none">Only alerts and unclassified tickets this week.</p>}
        } @else {
          <div class="rows" aria-hidden="true">@for (i of rowSlots; track i) {<span class="row sk-row"><i class="sk"></i></span>}</div>
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; container: lists / inline-size; }
    h2, p { margin: 0; }
    .lists {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--g-gap, 20px); align-items: stretch;
      transition: opacity var(--dur-2) ease-out;
    }
    .card {
      min-width: 0; padding: var(--g-pad, 24px); background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3);
      box-shadow: var(--neu-raised); container: list / inline-size;
    }
    .card-h { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); min-height: 28px; margin-bottom: var(--s2); }
    h2 { color: var(--ink); font-size: 15px; font-weight: 600; letter-spacing: -0.005em; line-height: 1.3; }
    .more {
      display: inline-flex; align-items: center; min-height: 28px; color: var(--duty); font-size: 13px; font-weight: 600;
      transition: color var(--dur-1) var(--ease-out);
    }
    .rows { display: flex; flex-direction: column; }
    .row {
      display: grid; grid-template-columns: minmax(0, 1fr) auto 3.5em; align-items: center; gap: var(--s3);
      min-height: 44px; margin: 0 calc(-1 * var(--s2)); padding: 0 var(--s2); border-radius: var(--r1);
      color: var(--ink); font-size: 15px; transition: background-color var(--dur-1) var(--ease-out);
    }
    .row + .row { box-shadow: inset 0 1px 0 var(--line-soft); }
    .row:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .r-name { min-width: 0; padding: 10px 0; line-height: 1.35; }
    .r-num, .r-chg { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
    .r-chg { color: var(--ink-3); font-size: 13px; }
    .r-chg.word { font-family: var(--font-ui); letter-spacing: 0; }
    .r-chg[data-tone='up'] { color: var(--warn); }
    .r-chg[data-tone='down'] { color: var(--ok); }
    .row.topic { grid-template-columns: minmax(0, 14em) minmax(40px, 1fr) 3.5em; }
    .r-bar { display: block; height: 6px; overflow: hidden; border-radius: 999px; background: var(--well); box-shadow: var(--neu-inset); }
    .r-bar i { display: block; height: 100%; border-radius: inherit; background: var(--ink-3); opacity: 0.75; transform-origin: left;
      transition: opacity var(--dur-1) var(--ease-out); }
    .none { padding: 10px 0; color: var(--ink-3); font-size: 15px; line-height: 1.5; }
    .sk-row { display: flex; }
    .sk { display: block; width: 100%; height: 14px; border-radius: var(--r1); background: var(--raise); }
    .sk-row:nth-child(2) .sk { width: 82%; }
    .sk-row:nth-child(3) .sk { width: 70%; }
    .sk-row:nth-child(4) .sk { width: 76%; }
    .busy { opacity: 0.55; }
    @container list (max-width: 400px) {
      .row.topic { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0; padding-bottom: 12px; }
      .row.topic .r-name { grid-column: 1; grid-row: 1; padding-bottom: 6px; }
      .row.topic .r-num { grid-column: 2; grid-row: 1; padding: 10px 0 6px; }
      .row.topic .r-bar { grid-column: 1 / -1; grid-row: 2; height: 4px; }
    }
    @container lists (max-width: 700px) { .lists { grid-template-columns: minmax(0, 1fr); } }
    @container lists (max-width: 480px) { .lists { --g-gap: 14px; --g-pad: 16px; } }
    @media (hover: hover) {
      .row:hover { background: var(--raise); }
      .more:hover { color: var(--duty-hover); }
      .row:hover .r-bar i { opacity: 1; }
    }
    @media (pointer: coarse) { .more { min-height: 44px; margin: -8px 0; } }
    @media (prefers-reduced-motion: no-preference) {
      .card { animation: g-rise var(--dur-3) var(--ease-out) backwards; animation-delay: calc(220ms + var(--i, 0) * 45ms); }
      .row { animation: g-fade var(--dur-2) var(--ease-out) backwards; animation-delay: calc(300ms + var(--i, 0) * 30ms); }
      .r-bar i { animation: g-grow var(--dur-3) var(--ease-out) backwards; animation-delay: calc(320ms + var(--i, 0) * 30ms); }
      .sk { animation: g-pulse 1.4s ease-in-out infinite; }
      :host-context(.g-calm) .card { animation: g-fade 200ms ease-out backwards; }
      :host-context(.g-calm) .row, :host-context(.g-calm) .r-bar i { animation: none; }
    }
    @keyframes g-rise { from { opacity: 0; transform: translateY(8px); } }
    @keyframes g-fade { from { opacity: 0; } }
    @keyframes g-grow { from { transform: scaleX(0); } }
    @keyframes g-pulse { 50% { opacity: 0.5; } }
  `,
})
export class GlanceListsComponent {
  protected readonly store = inject(HomePulseStore);

  protected readonly id = `g-list-${++nextId}-`;
  protected readonly rowSlots = Array.from({ length: LIST_ROWS }, (_, i) => i);

  protected readonly changes = computed(() => {
    const d = this.store.insight();
    const w = this.store.week();
    return d && w ? changeRows(d, w) : [];
  });
  protected readonly topics = computed(() => {
    const d = this.store.insight();
    const w = this.store.week();
    return d && w ? topicRows(d, w, this.changes().map((r) => r.topic)) : [];
  });
  protected readonly exploreLink = computed(() => {
    const w = this.store.week();
    return w ? homeLinks(w, '').explore : null;
  });
  protected readonly weekLabel = computed(() => {
    const w = this.store.week();
    return w ? weekName(w.from) : 'last week';
  });
  protected readonly prevLabel = computed(() => {
    const from = this.store.insight()?.totals.prev_from;
    return from ? weekName(from) : 'the week before';
  });
}
