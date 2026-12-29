import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtInt } from '../tickets/ui/chart-math';
import { changeRows } from './editorial-model';
import { FigTextComponent } from './fig-text.component';
import { HomePulseStore } from './home-pulse.store';
import { exploreParams, homeLinks, weekName } from './pulse-model';

/**
 * What changed, as a plain ranked list: one row per change with the topic, its count and a short note.
 * Each row opens Explore narrowed to it. A wide column keeps a row on one line; a narrow one puts the
 * note under the topic. The note is never squeezed: a long topic wraps instead.
 */
@Component({
  selector: 'app-changed-list',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, FigTextComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.calm]': '!animate()' },
  template: `
    <section class="changed" aria-labelledby="ed-changed-h">
      <h2 id="ed-changed-h" class="sec-h">{{ title() }}</h2>
      @if (store.insight()) {
        @if (rows().length) {
          <ol class="rows" [class.busy]="store.refreshing()">
            @for (r of rows(); track r.id; let i = $index) {
              <li [style.--i]="i">
                @if (r.params) {
                  <a class="row press" [class.text]="r.count === null" [class.warn]="r.warn" routerLink="/tickets/explore"
                    [queryParams]="r.params" [attr.aria-label]="r.aria">
                    <ng-container *ngTemplateOutlet="body; context: { $implicit: r }" />
                  </a>
                } @else {
                  <p class="row text" [class.warn]="r.warn">{{ r.label }}</p>
                }
              </li>
            }
          </ol>
        } @else {
          <p class="none">Nothing unusual last week.</p>
        }
        @if (allTopics(); as params) {<a class="sec-link press" routerLink="/tickets/explore" [queryParams]="params">All topics</a>}
      } @else {
        <div class="sk-rows" aria-hidden="true">@for (n of [1, 2, 3, 4]; track n) {<span></span>}</div>
      }
    </section>

    <ng-template #body let-r>
      <span class="r-label">{{ r.label }}</span>
      @if (r.count !== null) {<span class="r-n">{{ fmt(r.count) }}</span>}
      @if (r.note.length) {<span class="r-note"><app-fig-text [text]="r.note" /></span>}
    </ng-template>
  `,
  styles: `
    :host { display: block; min-width: 0; container: changed / inline-size; }
    p, h2, ol { margin: 0; }
    .sec-h { color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.3; letter-spacing: -0.005em; }
    .rows { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--s3); padding: 0; margin: var(--s2) calc(-1 * var(--s2)) 0; list-style: none; }
    .rows li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
    .rows li + li { box-shadow: inset 0 1px 0 var(--line-soft); }
    .row {
      display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; grid-template-areas: "label n" "note .";
      align-items: baseline; padding: var(--s2); border-radius: var(--r1);
      color: var(--ink); font-size: var(--t-body); line-height: 1.45; transition: background-color var(--dur-1) var(--ease-out);
    }
    .row.text { grid-template-areas: "label label"; color: var(--ink-2); }
    .row.warn { color: var(--warn); }
    .r-label { grid-area: label; min-width: 0; overflow-wrap: anywhere; }
    .r-n { grid-area: n; text-align: right; font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .r-note { grid-area: note; color: var(--ink-3); font-size: var(--t-small); white-space: nowrap; }
    .none { margin-top: var(--s2); color: var(--ink-2); font-size: var(--t-body); }
    .sec-link {
      display: inline-flex; align-items: center; min-height: 36px; margin-top: var(--s2);
      color: var(--duty); font-size: var(--t-body); transition: color var(--dur-1) var(--ease-out);
    }
    .busy { opacity: 0.55; transition: opacity var(--dur-2) var(--ease-out); }
    .sk-rows { display: flex; flex-direction: column; gap: var(--s3); margin-top: var(--s3); }
    .sk-rows span { display: block; height: 40px; border-radius: var(--r1); background: var(--raise); }
    @media (hover: hover) {
      a.row:hover { background: var(--raise); }
      .sec-link:hover { color: var(--duty-hover); }
    }
    @media (pointer: coarse) {
      .row { padding-block: 12px; }
      .sec-link { min-height: 44px; }
    }
    @media (prefers-reduced-motion: no-preference) {
      :host(:not(.calm)) .rows li { animation: row-in var(--dur-2) var(--ease-out) backwards; animation-delay: calc(320ms + var(--i, 0) * 40ms); }
      .sk-rows span { animation: sk-pulse 1.4s ease-in-out infinite; }
    }
    @keyframes row-in { from { opacity: 0; } }
    @keyframes sk-pulse { 50% { opacity: 0.5; } }
    /* wide enough for one line per row: the label column fits the longest topic, so the eye never travels;
       the note column keeps its whole text, so when space is short the topic wraps rather than the note clipping */
    @container changed (min-width: 360px) {
      .rows { grid-template-columns: minmax(0, max-content) auto minmax(max-content, 1fr); }
      .row { grid-template-areas: "label n note"; }
      .row.text { grid-template-areas: "label label label"; }
      .r-note { font-size: var(--t-body); }
    }
    @container changed (min-width: 480px) { .rows { column-gap: var(--s5); } }
  `,
})
export class ChangedListComponent {
  protected readonly store = inject(HomePulseStore);
  protected readonly fmt = fmtInt;
  /** First visit: the rows fade in one after another. Coming back or switching in shows them settled. */
  readonly animate = input(true);

  protected readonly title = computed(() => {
    const from = this.store.insight()?.period.prev_from;
    return from ? `What changed from ${weekName(from)}` : 'What changed';
  });
  protected readonly rows = computed(() => {
    const d = this.store.insight();
    const w = this.store.week();
    if (!d || !w) return [];
    return changeRows(d.findings, d.topics).map((r) => ({ ...r, params: r.filter ? exploreParams(w, '', r.filter) : null }));
  });
  protected readonly allTopics = computed(() => {
    const w = this.store.week();
    return w ? homeLinks(w, '').explore : null;
  });
}
