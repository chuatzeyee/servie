import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Signal, computed, inject, signal, viewChild } from '@angular/core';
import { Insight, RankRow, TicketFilters } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { BarListComponent } from '../ui/bar-list.component';
import { FilterKey, applyFilter } from './filter-chips.component';
import { LoadErrorComponent } from './load-error.component';

type RankKey = 'topics' | 'applications' | 'departments' | 'teams' | 'priorities';

export interface BreakdownPanel {
  title: string;
  key: FilterKey;
  rows: RankRow[];
  total: number;
  side: boolean; // short labels: departments, teams, priorities
}

/** wide: 1600 px and up, one row of panels; mid: 1200 px and up, side panels stack in the third column; narrow: auto-fit. */
export type BreakdownLayout = 'wide' | 'mid' | 'narrow';

interface Dim {
  rank: RankKey;
  title: string;
  key: FilterKey;
  min: number; // fewest ranked values worth a panel
}

const MAIN: readonly Dim[] = [
  { rank: 'topics', title: 'Topics', key: 'topic', min: 0 },
  { rank: 'applications', title: 'Applications', key: 'application', min: 0 },
];
// the order of the panels; States has no ranking in Insight, so Priorities fills the "States/Priorities" slot
const SIDE: readonly Dim[] = [
  { rank: 'departments', title: 'Departments', key: 'department', min: 1 },
  { rank: 'teams', title: 'Teams', key: 'team', min: 2 }, // one team is not a breakdown
  { rank: 'priorities', title: 'Priorities', key: 'priority', min: 1 },
];

function panel(d: Dim, rows: RankRow[], side: boolean): BreakdownPanel {
  // the tail counts only what this ranking holds, so "N more" is about this dimension
  return { title: d.title, key: d.key, rows, total: rows.reduce((s, r) => s + r.count, 0), side };
}

/**
 * Every breakdown panel for a slice: Topics and Applications always, then each side dimension that has data.
 * A dimension that is already filtered would rank one value at 100%, so its chip says it all and it is left out.
 */
export function breakdownPanels(data: Insight | null, filters: TicketFilters = {}): BreakdownPanel[] {
  if (!data || data.totals.total === 0) return []; // the ticket list explains an empty slice
  const open = (d: Dim) => !filters[d.key];
  return [
    ...MAIN.filter(open).map((d) => panel(d, data[d.rank], false)),
    ...SIDE.filter((d) => open(d) && data[d.rank].length >= d.min).map((d) => panel(d, data[d.rank], true)),
  ];
}

/**
 * Bars shown per panel. In the mid layout the side panels stack beside Topics and Applications,
 * so they show fewer rows and the two main panels show more to fill the same height.
 */
export function breakdownLimits(layout: BreakdownLayout, sides: number): { main: number; side: number } {
  if (layout !== 'mid' || sides < 2) return { main: 5, side: 5 };
  return sides >= 3 ? { main: 10, side: 2 } : { main: 8, side: 3 };
}

/** A signal that follows a media query for the component's lifetime. */
function mediaSignal(query: string): Signal<boolean> {
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null;
  const matches = signal(mql?.matches ?? false);
  if (mql) {
    const onChange = (e: MediaQueryListEvent) => matches.set(e.matches);
    mql.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => mql.removeEventListener('change', onChange));
  }
  return matches.asReadonly();
}

/**
 * Cross-filter panels from the filtered insight: clicking a bar adds that value as a filter.
 * While a narrower slice loads, the last panels stay (dimmed) so their bars reshape instead of collapsing to skeletons.
 * On phones the panels become a swipeable carousel so the ticket list is not three screens down.
 */
@Component({
  selector: 'app-explore-breakdowns',
  standalone: true,
  imports: [BarListComponent, LoadErrorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.exploreError(); as err) {
      <app-load-error title="Rankings could not be loaded" [message]="err" (retry)="store.retry()" />
    } @else if (panels().length) {
      <div #grid class="grid" [class]="'s' + sides()" [class.busy]="busy()" [attr.aria-busy]="busy()" (scroll)="onScroll()">
        @for (p of panels(); track p.key; let i = $index) {
          <section class="card panel enter" [style.--i]="i" [class.main]="!p.side" [attr.aria-label]="p.title + ' breakdown'">
            <h3>{{ p.title }}</h3>
            @if (p.rows.length) {
              <tk-bar-list [rows]="p.rows" [label]="p.title" [limit]="p.side ? limits().side : limits().main" [total]="p.total"
                [showSplit]="false" [showShare]="false" [showDelta]="false" (pick)="filter(p.key, $event)" />
            } @else {
              <p class="none">Nothing to rank for these filters.</p>
            }
          </section>
        }
      </div>
      @if (phone() && panels().length > 1) {
        <div class="dots" role="group" aria-label="Breakdown panels">
          @for (p of panels(); track p.key; let i = $index) {
            <button type="button" class="dot" [class.on]="i === slide()" [attr.aria-label]="'Show ' + p.title"
              [attr.aria-current]="i === slide() ? 'true' : null" (click)="goToSlide(i)"></button>
          }
        </div>
      }
    } @else if (!data()) {
      <div class="grid s2 loading" aria-busy="true" aria-label="Loading breakdowns">
        @for (side of skeleton; track $index) {
          <div class="card panel sk-wrap" [class.main]="!side"><span class="bone skeleton head"></span>
            @for (w of side ? bones.slice(0, 3) : bones; track $index) {<span class="bone skeleton" [style.width.%]="w"></span>}
          </div>
        }
      </div>
    }
  `,
  styles: `
    .grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--ta-gap);
      transition: opacity 150ms var(--ease-out, ease-out);
    }
    .grid.busy { opacity: 0.6; transition-delay: 180ms; }
    /* mid: Topics | Applications | the short dimensions stacked in the third column */
    @media (min-width: 1200px) {
      .grid { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.2fr) minmax(0, 1fr); }
      .grid.s0 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .grid.s2 > .main { grid-row: span 2; }
      .grid.s3 > .main { grid-row: span 3; }
    }
    /* wide: every panel side by side */
    @media (min-width: 1600px) {
      .grid.s2 > .main, .grid.s3 > .main { grid-row: auto; }
      .grid.s2 { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1.3fr) repeat(2, minmax(0, 1fr)); }
      .grid.s3 { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1.3fr) repeat(3, minmax(0, 1fr)); }
    }
    .card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); }
    .panel { min-width: 0; padding: var(--s3); }
    h3 {
      display: flex; align-items: center; height: 28px; margin: 0 0 var(--s1); padding: 0 10px;
      font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3);
    }
    .none { padding: var(--s2) 8px; color: var(--ink-3); font-size: var(--t-small); }
    /* bones use the global .skeleton shimmer; only their shape lives here */
    .sk-wrap { display: flex; flex-direction: column; gap: 14px; padding: var(--s4); }
    .sk-wrap.main { min-height: 260px; }
    .bone { height: 12px; border-radius: 4px; }
    .bone.head { width: 30%; height: 10px; margin-bottom: 6px; }
    .dots { display: flex; justify-content: center; gap: 2px; margin-top: calc(-1 * var(--s2)); }
    .dot { position: relative; width: 24px; height: 24px; padding: 0; border: 0; background: none; cursor: pointer; }
    .dot::after {
      content: ''; position: absolute; inset: 9px; border-radius: 999px; background: var(--line-strong);
      transition: background var(--dur-2, 240ms) var(--ease-out, ease-out), transform var(--dur-2, 240ms) var(--ease-out, ease-out);
    }
    .dot.on::after { background: var(--duty-hover); transform: scale(1.35); }
    .dot:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; border-radius: 999px; }
    @media (prefers-reduced-motion: no-preference) {
      .enter { animation: bd-rise var(--dur-3, 420ms) var(--ease-out, ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
    }
    @keyframes bd-rise { from { opacity: 0; transform: translateY(8px); } }
    /* phones: one swipeable row, the next card peeking in */
    @media (max-width: 600px) {
      .grid {
        grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: 86%; gap: var(--s2);
        overflow-x: auto; overscroll-behavior-x: contain; scroll-snap-type: x mandatory; scrollbar-width: none;
        margin: 0 calc(-1 * var(--s3)); padding: 0 var(--s3); scroll-padding: 0 var(--s3);
      }
      .grid::-webkit-scrollbar { display: none; }
      .panel { scroll-snap-align: start; }
      .grid.loading .panel:not(:first-child) { display: none; }
      .grid.loading { grid-auto-columns: 100%; }
    }
  `,
})
export class BreakdownsComponent {
  protected readonly store = inject(TicketsStore);
  protected readonly bones = [92, 70, 58, 44, 36, 28];
  protected readonly skeleton = [false, false, true, true]; // two main panels, two short ones

  private readonly wide = mediaSignal('(min-width: 1600px)');
  private readonly midUp = mediaSignal('(min-width: 1200px)');
  protected readonly phone = mediaSignal('(max-width: 600px)');
  private readonly layout = computed<BreakdownLayout>(() => (this.wide() ? 'wide' : this.midUp() ? 'mid' : 'narrow'));
  private readonly grid = viewChild<ElementRef<HTMLElement>>('grid');

  /** The last insight shown, kept while a newer slice loads (a first filter has no data of its own yet). */
  private last: Insight | null = null;
  protected readonly data = computed(() => {
    const now = this.store.explore();
    if (now) this.last = now;
    else if (!this.store.exploreLoading()) this.last = null;
    return now ?? this.last;
  });
  protected readonly busy = computed(() => this.store.exploreLoading() && this.data() !== null);
  protected readonly panels = computed(() => breakdownPanels(this.data(), this.store.view().filters));
  protected readonly sides = computed(() => this.panels().filter((p) => p.side).length);
  protected readonly limits = computed(() => breakdownLimits(this.layout(), this.sides()));
  protected readonly slide = signal(0);

  protected filter(key: FilterKey, label: string): void {
    applyFilter(this.store, key, label);
  }

  protected onScroll(): void {
    const el = this.grid()?.nativeElement;
    const card = el?.querySelector<HTMLElement>('.panel');
    if (!el || !card) return;
    this.slide.set(Math.round(el.scrollLeft / (card.offsetWidth + 10)));
  }

  protected goToSlide(i: number): void {
    const el = this.grid()?.nativeElement;
    const card = el?.querySelectorAll<HTMLElement>('.panel')[i];
    if (!el || !card) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: card.offsetLeft - (el.firstElementChild as HTMLElement).offsetLeft, behavior: reduce ? 'auto' : 'smooth' });
  }
}
