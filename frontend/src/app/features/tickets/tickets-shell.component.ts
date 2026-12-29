import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject,
  signal, untracked, viewChild,
} from '@angular/core';
import { Params, Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlay, lucideSettings } from '@ng-icons/lucide';
import { DateRange, rangeDays, resolvePreset } from './state/period';
import { TicketsStore, TicketsView, sharedView, toQueryParams } from './state/tickets-store';
import { FilterBarComponent } from './ui/filter-bar.component';
import { FreshnessChipComponent } from './ui/freshness-chip.component';
import { COMPACT_QUERY, DUR, EASE_OUT, mediaSignal, prefersReducedMotion } from './ui/motion';

type TabView = Extract<TicketsView, 'brief' | 'explore' | 'trends' | 'reports'>;

const TABS: readonly { view: TabView; label: string }[] = [
  { view: 'brief', label: 'Brief' },
  { view: 'explore', label: 'Explore' },
  { view: 'trends', label: 'Trends' },
  { view: 'reports', label: 'Reports' },
];

/** Trends needs a long window: shorter ranges switch to the last 12 months, year on year. */
const TRENDS_MIN_DAYS = 56;
/** Gap kept between the sticky chrome and anything scrolled into view under it. */
const SCROLL_GAP = 12;
/** Under this width the two rows of the chrome do not fit on one grid: title, tabs and filters go under each other. */
const GRID_MIN = 880;
/** Under this width the data status is one round button: with names and days it would run into the tabs. */
const STATUS_MIN = 1140;

function needsTrendsWindow(range: DateRange): boolean {
  const days = rangeDays(range);
  return days > 0 && days < TRENDS_MIN_DAYS;
}

interface Pill {
  x: number;
  w: number;
}

/**
 * Ticket Analyser chrome: title and tabs, filter bar, and the routed view. Its two rows share one grid
 * (--ta-cols): title over period, tabs over comparison and scope, actions over the rarer switches.
 */
@Component({
  selector: 'app-tickets-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, NgIcon, FilterBarComponent, FreshnessChipComponent],
  providers: [provideIcons({ lucidePlay, lucideSettings })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ta" [class.stacked]="stacked()">
      <header #chrome class="chrome">
        <div class="top">
          <h1 #titleRow class="title">Ticket Analyser</h1>
          <nav #tabList class="tabs" [class.has-pill]="pill() !== null" role="tablist" aria-label="Ticket Analyser views">
            @if (pill(); as p) {
              <span class="pill" [class.glide]="glide()" aria-hidden="true" [style.width.px]="p.w" [style.transform]="'translateX(' + p.x + 'px)'"></span>
            }
            @for (t of tabs; track t.view) {
              <a
                role="tab"
                class="tab"
                [routerLink]="t.view"
                [queryParams]="tabParams()[t.view]"
                [attr.aria-selected]="store.activeView() === t.view"
              >
                {{ t.label }}
              </a>
            }
          </nav>
          <div class="actions">
            <app-freshness-chip
              [narrow]="snug()"
              [sources]="store.sources()"
              [error]="store.sourcesError()"
              [today]="store.today()"
              (retry)="store.reloadSources()"
            />
            <a
              class="icon-btn"
              routerLink="settings"
              [queryParams]="store.sharedParams()"
              aria-label="Settings"
              title="Settings"
              [attr.aria-current]="store.activeView() === 'settings' ? 'page' : null"
            >
              <ng-icon name="lucideSettings" size="18" />
            </a>
            <button type="button" class="btn btn-primary present" (click)="present()" aria-label="Present">
              <ng-icon name="lucidePlay" size="15" /><span class="present-label">Present</span>
            </button>
          </div>
        </div>
        @if (store.activeView() !== 'settings') {
          <app-filter-bar [compact]="stacked()" [width]="width()" />
        } @else {
          <div class="crumb"><strong>Settings</strong><span>Data sources, classification rules and data quality</span></div>
        }
        <span class="progress" [class.on]="busy()" aria-hidden="true"></span>
      </header>
      <div #content class="content">
        <router-outlet (activate)="onActivate()" />
      </div>
    </div>
  `,
  styles: `
    :host { display: block; --ta-stick: var(--s6); }
    .ta { --ta-cols: 320px minmax(0, 1fr) auto; max-width: 1440px; margin: calc(var(--s3) - var(--s6)) auto 0; }
    .chrome {
      /* .main pads its scrollport; stick flush to its top edge (--ta-stick is measured from .main) */
      position: sticky; top: calc(-1 * var(--ta-stick)); z-index: 20;
      display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s3); padding: var(--s3) 0;
    }
    /* Full-bleed band: the fill and hairline reach the scrollport edges via a clipped box-shadow
       (ink overflow, so no horizontal scroll). The clip lives on this pseudo-element, never on
       .chrome itself: clipping .chrome also cut off the period-picker and freshness popovers. */
    .chrome::before {
      content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
      background: color-mix(in oklab, var(--void) 93%, transparent);
      box-shadow: 0 0 0 100vmax color-mix(in oklab, var(--void) 93%, transparent), 0 1px 0 100vmax var(--line);
      clip-path: inset(calc(-1 * var(--s3)) -100vmax -1px -100vmax);
      -webkit-backdrop-filter: blur(16px) saturate(1.2); backdrop-filter: blur(16px) saturate(1.2);
    }
    /* scroll elevation: a soft neutral shadow fades in once content passes under the band */
    .chrome::after {
      content: ''; position: absolute; left: 0; right: 0; bottom: -14px; height: 14px; pointer-events: none;
      background: linear-gradient(rgba(0, 0, 0, 0.32), transparent); opacity: 0;
    }
    @supports (animation-timeline: scroll()) {
      .chrome::after { animation: lift linear both; animation-timeline: scroll(nearest block); animation-range: 0 56px; }
    }
    @keyframes lift { to { opacity: 1; } }
    .progress {
      position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; overflow: hidden; pointer-events: none;
      opacity: 0; transition: opacity var(--dur-2) var(--ease-out);
    }
    .progress::after {
      content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 30%; border-radius: 1px;
      background: linear-gradient(90deg, transparent, var(--duty-hover), transparent);
    }
    .progress.on { opacity: 0.9; }
    .progress.on::after { animation: sweep calc(var(--dur-4) * 1.5) var(--ease-in-out) infinite; }
    @keyframes sweep { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
    .top, .crumb { display: grid; grid-template-columns: var(--ta-cols); align-items: center; gap: var(--s2); min-height: var(--ta-ctl-h); }
    .title { font-size: var(--t-h1); font-weight: 650; letter-spacing: -0.02em; line-height: var(--ta-ctl-h); white-space: nowrap; }
    .tabs { position: relative; display: flex; gap: var(--s1); align-self: stretch; align-items: center; }
    .pill {
      position: absolute; top: 50%; left: 0; height: var(--ta-ctl-h); margin-top: calc(var(--ta-ctl-h) / -2);
      /* the latched key: the selected tab sits pressed into the console, and the latch glides between tabs */
      border-radius: var(--ta-ctl-r); background: var(--duty-tint); box-shadow: var(--neu-latched); pointer-events: none;
    }
    .pill.glide { transition: transform var(--dur-2) var(--ease-out), width var(--dur-2) var(--ease-out); }
    .tab {
      position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center;
      height: var(--ta-ctl-h); padding: 0 var(--s3);
      border-radius: var(--ta-ctl-r); color: var(--ink-3); font-size: var(--t-body); font-weight: 500; white-space: nowrap;
      box-shadow: var(--neu-key);
      transition: color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .tab[aria-selected='true'] { color: var(--ink); font-weight: 600; box-shadow: none; }
    .tabs:not(.has-pill) .tab[aria-selected='true'] { background: var(--duty-tint); box-shadow: var(--neu-latched); }
    .tab:active { transform: scale(0.97); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .tab:focus-visible, .icon-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .actions { display: flex; align-items: center; gap: var(--s2); }
    .icon-btn {
      display: inline-flex; align-items: center; justify-content: center; width: var(--ta-ctl-h); height: var(--ta-ctl-h);
      border-radius: 50%; border: 1px solid var(--line); background: var(--raise); color: var(--ink-2);
      transition: color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .icon-btn:active { transform: scale(0.94); }
    /* Settings open: the key stays latched down */
    .icon-btn[aria-current='page'] { color: var(--duty); background: var(--duty-tint); border-color: var(--ring); box-shadow: var(--neu-latched); }
    /* the chip follows the window's width, not the room it has here; its aria-label and its popover say the rest */
    .present { height: var(--ta-ctl-h); padding: 0 var(--s4); font-size: var(--t-small); gap: var(--s1); }
    .crumb { font-size: var(--t-small); color: var(--ink-3); }
    .crumb span { grid-column: 2 / -1; }
    .crumb strong { color: var(--ink); font-size: var(--t-body); font-weight: 600; }
    .content { padding-top: var(--s5); }
    @media (hover: hover) {
      .tab:hover:not([aria-selected='true']) { color: var(--ink); transform: translateY(-1px); }
      .tab:active:hover:not([aria-selected='true']) { transform: scale(0.97); }
      .icon-btn:hover { color: var(--ink); border-color: var(--line-strong); }
      .icon-btn[aria-current='page']:hover { color: var(--duty); border-color: var(--ring); transform: none; }
    }
    /* tablets, phones and a narrow window: title and actions on one row, tabs on the next; the title row
       scrolls away and the tabs plus filter row stay pinned */
    .ta.stacked { margin-top: calc(-1 * var(--ta-stick)); }
    .stacked .chrome { gap: var(--s2); padding: var(--s2) 0 var(--s3); top: calc(-1 * var(--ta-stick) - var(--ta-title-h, 0px)); }
    /* stuck, the band is solid: no blur, nothing scrolling shows through it */
    .stacked .chrome::before {
      background: var(--void);
      box-shadow: 0 0 0 100vmax var(--void), 0 1px 0 100vmax var(--line);
      clip-path: inset(-100vmax -100vmax -1px -100vmax);
      -webkit-backdrop-filter: none; backdrop-filter: none;
    }
    .stacked .top { grid-template-columns: minmax(0, 1fr) auto; }
    .stacked .title { font-size: 20px; line-height: 44px; overflow: hidden; }
    /* the tabs become a segmented track (an inset well) with a raised sliding thumb, as wide as the row under it */
    .stacked .tabs { grid-column: 1 / -1; grid-row: 2; padding: 2px; border-radius: calc(var(--ta-ctl-r) + 2px);
      background: var(--well); border: 1px solid var(--line); gap: 2px; box-shadow: var(--neu-inset); }
    .stacked .pill { background: var(--raise); box-shadow: var(--neu-key), 0 0 0 1px var(--line-strong); }
    .stacked .tab { flex: 1 1 0; padding: 0 var(--s1); box-shadow: none; }
    .stacked .tabs:not(.has-pill) .tab[aria-selected='true'] { background: var(--raise); box-shadow: var(--neu-key); }
    .stacked .crumb { display: none; }
    .stacked .content { padding-top: var(--s4); }
    @media (max-width: 600px) {
      .present { width: var(--ta-ctl-h); padding: 0; justify-content: center; border-radius: 50%; }
      .present-label { display: none; }
    }
    @media (pointer: coarse) {
      .ta { --ta-ctl-h: 44px; }
      .tabs .tab, .tabs .pill { height: 40px; }
      .tabs .pill { margin-top: -20px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .pill.glide { transition: none; }
      .progress.on::after { animation: none; left: 35%; }
    }
  `,
})
export class TicketsShellComponent {
  protected readonly store = inject(TicketsStore);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly tabs = TABS;

  private readonly chrome = viewChild.required<ElementRef<HTMLElement>>('chrome');
  private readonly titleEl = viewChild.required<ElementRef<HTMLElement>>('titleRow');
  private readonly tabsEl = viewChild.required<ElementRef<HTMLElement>>('tabList');
  private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');

  protected readonly pill = signal<Pill | null>(null);
  protected readonly glide = signal(false);
  /** Width of the chrome; 0 until it is measured. */
  protected readonly width = signal(0);
  private readonly small = mediaSignal(COMPACT_QUERY);
  protected readonly stacked = computed(() => this.small() || (this.width() > 0 && this.width() < GRID_MIN));
  protected readonly snug = computed(() => this.width() > 0 && this.width() < STATUS_MIN);
  private activations = 0;

  /** Something already on screen is being refreshed (the 2px sweep under the chrome). */
  protected readonly busy = computed(
    () =>
      (this.store.overviewLoading() && this.store.overview() !== null) ||
      (this.store.exploreLoading() && this.store.explore() !== null) ||
      (this.store.rowsLoading() && this.store.rows() !== null),
  );

  protected readonly tabParams = computed<Record<TabView, Params>>(() => {
    const shared = this.store.sharedParams();
    const v = sharedView(this.store.view());
    const trends = needsTrendsWindow(this.store.range())
      ? toQueryParams({ ...v, ...resolvePreset('last-12m', this.store.today(), null, this.store.fyMonth()), compare: 'yoy' })
      : shared;
    // re-clicking Explore keeps its filters
    const explore = this.store.activeView() === 'explore' ? toQueryParams(this.store.view()) : shared;
    return { brief: shared, explore, trends, reports: shared };
  });

  constructor() {
    effect(() => {
      this.store.activeView();
      untracked(() => afterNextRender(() => this.placePill(), { injector: this.injector }));
    });
    afterNextRender(() => this.observeLayout());
  }

  protected present(): void {
    this.router.navigateByUrl(this.store.presentUrl());
  }

  /** Tab or module switch: the routed view rises in (never on data refresh: the host is created once). */
  protected onActivate(): void {
    if (this.activations++ === 0 || prefersReducedMotion()) return;
    this.content().nativeElement.animate(
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: DUR[2], easing: EASE_OUT },
    );
  }

  /** Measure the scroll container's padding and the chrome, and keep focus targets clear of the band. */
  private observeLayout(): void {
    const main = this.host.nativeElement.closest<HTMLElement>('.main');
    const chrome = this.chrome().nativeElement;
    const update = () => {
      this.width.set(chrome.clientWidth);
      this.placePill();
      const style = main ? getComputedStyle(main) : null;
      const pad = style ? parseFloat(style.paddingTop) || 0 : 40;
      const host = this.host.nativeElement.style;
      host.setProperty('--ta-stick', `${pad}px`);
      const titleRow = this.stacked() ? this.titleEl().nativeElement.offsetHeight + 10 : 0;
      host.setProperty('--ta-title-h', `${titleRow}px`);
      if (main) {
        const pinned = chrome.offsetHeight - titleRow;
        main.style.setProperty('--ta-chrome-h', `${pinned}px`);
        main.style.scrollPaddingTop = `${pinned + SCROLL_GAP}px`;
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(chrome);
    if (main) observer.observe(main);
    update();
    this.injector.get(DestroyRef).onDestroy(() => {
      observer.disconnect();
      main?.style.removeProperty('--ta-chrome-h');
      main?.style.removeProperty('scroll-padding-top');
    });
  }

  /** Slide the shared pill under the selected tab; no pill on Settings. */
  private placePill(): void {
    const tab = this.tabsEl().nativeElement.querySelector<HTMLElement>('.tab[aria-selected="true"]');
    if (!tab || !tab.offsetWidth) {
      this.pill.set(null);
      this.glide.set(false);
      return;
    }
    const next = { x: tab.offsetLeft, w: tab.offsetWidth };
    const prev = this.pill();
    if (prev && prev.x === next.x && prev.w === next.w) return;
    this.pill.set(next);
    if (!prev) setTimeout(() => this.glide.set(true), 50);
  }
}
