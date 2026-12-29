import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRotateCw } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { TicketsApi } from '../data/tickets-api';
import { InsightQuery } from '../models';
import { comparisonFlags } from '../state/coverage';
import { createLoader } from '../state/loader';
import { latestCompleteWeek } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { ChromeCommand, DeckChromeComponent, DeckTheme, isTheme } from './deck-chrome.component';
import { DeckDrillComponent, DrillData } from './deck-drill.component';
import { DrillTarget, drillHeader, drillQuery, samplesQuery } from './deck-drill-model';
import { DeckHelpComponent } from './deck-help.component';
import { DeckNarrative } from './deck-narrative';
import { DeckAction, SlideId, TopicMode, buildSlides, keyAction, resolveIndex, scopeLabel } from './deck-model';
import { DeckSlideComponent } from './deck-slide.component';
import { DECK_STYLES, SlideExit } from './deck-motion';
import { COMPACT_QUERY, DeckSwipe, TAP_BACK_SHARE } from './deck-swipe';

const FALLBACK_RETURN = '/tickets/brief';
const THEME_KEY = 'ta-deck-theme';
const CHROME_IDLE_MS = 2500;
/** Clicks on these never advance the deck: they are controls or charts, not empty space. */
const NO_ADVANCE = 'button, a, input, select, textarea, [role="button"], [role="img"], [role="switch"], svg, tk-heatmap, figure';

/** Full-screen presentation of the current view. Renders outside the app shell. */
@Component({
  selector: 'app-tickets-deck',
  standalone: true,
  imports: [NgIcon, DeckChromeComponent, DeckDrillComponent, DeckHelpComponent, DeckSlideComponent],
  providers: [provideIcons({ lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'ta-deck theme-dark',
    role: 'dialog',
    'aria-modal': 'true',
    '[attr.aria-label]': '"Ticket Analyser presentation, " + periodLabel()',
    '[class.light]': 'theme() === "light"',
    '[class.deck-light]': 'theme() === "light"',
    '[class.idle]': '!chromeShown()',
    '[class.compact]': 'compact()',
    '[style.--dir]': 'dir()',
    '(document:keydown)': 'onKey($event)',
    '(document:fullscreenchange)': 'fullscreen.set(!!doc.fullscreenElement)',
    '(document:pointermove)': 'wake()',
    '(window:resize)': 'measure()',
  },
  template: `
    <main #stage class="stage" tabindex="-1" [attr.aria-label]="drill() ? 'Drill-down' : 'Slide ' + (index() + 1) + ' of ' + slides().length"
      (mousedown)="onStagePress($event)" (click)="onStageClick($event)" (contextmenu)="onContextMenu($event)"
      (pointerdown)="swipe.down($event)" (pointermove)="swipe.move($event)" (pointerup)="swipe.up($event)" (pointercancel)="swipe.cancel($event)">
      @if (store.overviewError(); as message) {
        <div class="state" role="alert">
          <h2>The numbers did not load</h2>
          <p>{{ message }}</p>
          <div class="actions">
            <button type="button" class="btn btn-primary" (click)="store.retry()"><ng-icon name="lucideRotateCw" size="16" /> Retry</button>
            <button type="button" class="btn" (click)="exit()">Exit</button>
          </div>
        </div>
      } @else {
        @if (drillView(); as dv) {
          <app-deck-drill [target]="dv.target" [header]="dv.header" [data]="drillData()" [error]="drillError()" [compare]="store.view().compare"
            [textOn]="textOn()" [backLabel]="slide().title" [viewportHeight]="viewportHeight()" [compact]="compact()"
            (back)="closeDrill()" (retry)="retryDrill()" (drill)="openDrill($event)" />
        } @else {
        @for (s of stack(); track s.def.id) {
          <app-deck-slide [class.ghost]="s.leaving" [attr.aria-hidden]="s.leaving ? 'true' : null" [attr.inert]="s.leaving ? '' : null"
            [style.--from-x.px]="s.leaving ? s.fromX : null" [style.--to-x.px]="s.leaving ? s.toX : null"
            [slide]="s.def" [insight]="insight()" [scope]="store.view().scope" [compare]="store.view().compare"
            [noise]="store.view().noise" [noiseCount]="store.noiseCount()" [periodLabel]="periodLabel()" [preset]="store.preset()" [fyMonth]="store.fyMonth()"
            [viewportHeight]="viewportHeight()" [canJump]="canJump()" [comparisonNote]="comparisonNote()" [actions]="actions()" [compact]="compact()"
            [(topicMode)]="topicMode" (drill)="openDrill($event)" (jumpLatest)="jumpLatest()" (includeNoise)="run({ type: 'noise' })" />
        }
        }
      }
    </main>
    <footer class="footer">
      <span>{{ org.profile().short_name }} Ticket Analyser</span><span class="sep" aria-hidden="true"></span>
      <span class="ctx">{{ scopeText() }}, {{ periodLabel() }}</span>
      @if (store.overviewLoading() && insight()) {<span class="sep" aria-hidden="true"></span><span class="busy" role="status">Updating</span>}
      <!-- the visible control pill covers this; when the pill fades on idle, the count stays here -->
      <span class="n" aria-hidden="true">{{ index() + 1 }} / {{ slides().length }}</span>
    </footer>
    <app-deck-chrome [slides]="slides()" [index]="index()" [visible]="chromeShown() || coarse()" [drilled]="drill() !== null"
      [theme]="theme()" [noise]="store.view().noise" [noiseCount]="store.noiseCount()" [textOn]="textOn()"
      [fullscreen]="fullscreen()" [compact]="compact()" [coarse]="coarse()"
      (go)="go($event)" (step)="step($event)" (command)="onCommand($event)" (hold)="holdChrome($event)" />
    @if (help()) {<app-deck-help (closed)="help.set(false)" />}
    @if (blank()) {<div class="blank" (click)="blank.set(false)"><span class="visually-hidden">Screen blanked. Press B or tap to resume.</span></div>}
    <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
  `,
  styles: DECK_STYLES,
})
export class DeckComponent {
  protected readonly org = inject(OrgProfileService);
  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly doc = inject(DOCUMENT);
  protected readonly win = this.doc.defaultView ?? window;

  private readonly injector = inject(Injector);
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');

  // ---- slides ----
  protected readonly insight = this.store.overview;
  private readonly narrative = inject(DeckNarrative);
  protected readonly actions = computed(() => this.narrative.actionsFor(this.baseQuery()));
  protected readonly slides = computed(() => buildSlides(this.insight(), this.actions().length));
  private readonly currentId = signal<SlideId>('title');
  private readonly lastIndex = signal(0);
  protected readonly index = computed(() => resolveIndex(this.slides(), this.currentId(), this.lastIndex()));
  protected readonly slide = computed(() => this.slides()[this.index()]);
  private readonly slideExit = new SlideExit();
  /** The current slide, plus the one being left while it slides out. */
  protected readonly stack = computed(() => this.slideExit.stack(this.slides(), this.slide()));
  protected readonly periodLabel = computed(() => this.insight()?.period.label ?? this.store.rangeLabel());
  /** A dataset missing from the comparison window, named next to the headline delta. */
  protected readonly comparisonNote = computed(() => {
    const i = this.insight();
    return i ? comparisonFlags(i, this.store.view().scope, this.store.sources()).join(', ') : '';
  });
  protected readonly scopeText = computed(() => scopeLabel(this.store.view().scope));
  /** Topics/Families grouping on the Topics slide; held here because a drill destroys the slide. */
  protected readonly topicMode = signal<TopicMode>('topics');

  // ---- deck state ----
  protected readonly theme = signal<DeckTheme>(this.initialTheme());
  protected readonly textOn = signal(false);
  protected readonly blank = signal(false);
  protected readonly help = signal(false);
  protected readonly fullscreen = signal(false);
  protected readonly chromeShown = signal(true);
  protected readonly viewportHeight = signal(this.win.innerHeight);
  protected readonly compact = signal(this.matches(COMPACT_QUERY));
  protected readonly coarse = signal(this.matches('(pointer: coarse)'));
  /** Direction of the last slide change (1 forward, -1 back): slides enter from that side. */
  protected readonly dir = signal<-1 | 1>(1);
  protected readonly swipe = new DeckSwipe({
    target: () => this.currentSlideEl(),
    // in a drill-down either swipe goes back to the slide, like the arrow keys
    canStep: (d) => !!this.drill() || (this.index() + d >= 0 && this.index() + d < this.slides().length),
    step: (d, dx) => (this.drill() ? this.closeDrill() : this.go(this.index() + d, dx)),
  });
  protected readonly announcement = signal('');
  private chromeHeld = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  /** True when an empty period sits after the data: offer the latest week that has data. */
  protected readonly canJump = computed(() => {
    const through = this.store.dataThrough();
    return through !== null && this.store.view().from > through;
  });

  // ---- drill ----
  protected readonly drill = signal<DrillTarget | null>(null);
  /** Accessible name of the bar that opened the drill; the slide re-renders, so focus returns by name. */
  private drillTrigger: string | null = null;
  private readonly baseQuery = computed<InsightQuery>(() => {
    const v = this.store.view();
    return { scope: v.scope, date_from: v.from, date_to: v.to, compare: v.compare, noise: v.noise };
  });
  private readonly drillRequest = computed(() => {
    const t = this.drill();
    return t ? { insight: drillQuery(this.baseQuery(), t), rows: samplesQuery(this.baseQuery(), t) } : null;
  });
  private readonly drillLoader = createLoader(
    this.drillRequest,
    (q) => forkJoin({ insight: this.api.insight(q.insight), rows: this.api.rows(q.rows) }),
    'Could not load this breakdown.',
  );
  /** Only the answer to the current drill: a slower, older response never shows under a newer header. */
  protected readonly drillData = computed<DrillData | null>(() => {
    const want = this.drillRequest();
    const got = this.drillLoader.loadedQuery();
    return want && got && JSON.stringify(want) === JSON.stringify(got) ? this.drillLoader.data() : null;
  });
  protected readonly drillError = computed(() => (this.drill() ? this.drillLoader.error() : null));
  protected readonly drillView = computed(() => {
    const target = this.drill();
    const i = this.insight();
    return target && i ? { target, header: drillHeader(i, target) } : null;
  });

  constructor() {
    afterNextRender(() => {
      this.stage().nativeElement.focus();
      // the Present click still counts as a user gesture; a reloaded or pasted deck URL does not
      if (this.win.navigator.userActivation?.isActive) this.enterFullscreen();
      this.wake();
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.idleTimer);
      this.slideExit.stop();
    });
  }

  // ---- input ----
  protected onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (target?.closest('input, textarea, select')) return;
    if ((e.key === ' ' || e.key === 'Enter') && target?.closest('button, [role="button"]')) return;
    const action = keyAction(e.key, this.drill() !== null);
    if (!action || (this.help() && action.type !== 'escape' && action.type !== 'help')) return;
    e.preventDefault();
    this.run(action);
  }

  /** Shift-press on empty space would extend a text selection, which then reads as a drag and blocks the click. */
  protected onStagePress(e: MouseEvent): void {
    if (e.shiftKey && !this.drill() && !this.clickedControl(e)) e.preventDefault();
  }

  /**
   * Click on empty space advances; Shift-click goes back. On touch a tap on the left third goes back.
   * Controls and charts keep their own clicks, and the click after a swipe is not a tap.
   */
  protected onStageClick(e: MouseEvent): void {
    if (this.swipe.takeClick() || this.drill() || this.clickedControl(e)) return;
    const touch = e instanceof PointerEvent ? e.pointerType !== 'mouse' && e.pointerType !== '' : this.coarse();
    const back = e.shiftKey || (touch && e.clientX < this.win.innerWidth * TAP_BACK_SHARE);
    this.step(back ? -1 : 1);
  }

  protected measure(): void {
    this.viewportHeight.set(this.win.innerHeight);
    this.compact.set(this.matches(COMPACT_QUERY));
  }

  protected onContextMenu(e: MouseEvent): void {
    if (this.drill() || this.clickedControl(e)) return;
    e.preventDefault();
    this.step(-1);
  }

  protected wake(): void {
    this.chromeShown.set(true);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.chromeHeld) this.chromeShown.set(false);
    }, CHROME_IDLE_MS);
  }

  protected holdChrome(held: boolean): void {
    this.chromeHeld = held;
    if (!held) this.wake();
  }

  /** Chrome buttons are the keyboard actions of the same name; Exit leaves at once (Esc would close a drill first). */
  protected onCommand(c: ChromeCommand): void {
    if (c === 'exit') this.exit();
    else this.run({ type: c });
  }

  // ---- actions ----
  protected run(a: DeckAction): void {
    switch (a.type) {
      case 'next': return this.step(1);
      case 'prev': return this.step(-1);
      case 'first': return this.go(0);
      case 'last': return this.go(this.slides().length - 1);
      case 'jump': return a.index < this.slides().length ? this.go(a.index) : undefined;
      case 'back': return this.closeDrill();
      case 'escape': return this.escape();
      case 'fullscreen': return this.toggleFullscreen();
      case 'blank': return this.blank.update((b) => !b);
      case 'noise': return this.store.patch({ noise: this.store.view().noise === 'hide' ? 'show' : 'hide' });
      case 'theme': return this.setTheme(this.theme() === 'dark' ? 'light' : 'dark');
      case 'text': return this.textOn.update((t) => !t);
      case 'help': return this.help.update((h) => !h);
    }
  }

  protected step(dir: -1 | 1): void {
    if (this.drill()) return this.closeDrill();
    this.go(this.index() + dir);
  }

  /**
   * Every slide change (keys, Home/End, 1 to 9, progress segments, swipes) comes through here, so it closes a drill
   * first. `dragged` is how far a swipe had pulled the old slide, so its exit continues from there.
   */
  protected go(i: number, dragged = 0): void {
    const slides = this.slides();
    const next = Math.max(0, Math.min(i, slides.length - 1));
    if (this.drill()) {
      // the drilled slide itself: plain Back, with focus returning to the bar that opened the drill
      if (slides[next].id === this.slide().id) return this.closeDrill();
      this.drillTrigger = null;
      this.drill.set(null);
    } else if (next !== this.index()) {
      this.dir.set(next > this.index() ? 1 : -1);
      this.leave(dragged);
    }
    const keepFocus = this.stage().nativeElement.contains(this.doc.activeElement);
    this.blank.set(false);
    this.stage().nativeElement.scrollTop = 0;
    this.currentId.set(slides[next].id);
    this.lastIndex.set(next);
    this.announcement.set(`Slide ${next + 1} of ${slides.length}: ${slides[next].title}`);
    if (keepFocus) this.stage().nativeElement.focus();
  }

  protected openDrill(t: DrillTarget): void {
    if (!this.drill()) this.drillTrigger = this.doc.activeElement?.getAttribute('aria-label') ?? null;
    this.drill.set(t);
    this.announcement.set(`Drill-down: ${t.label}`);
  }

  protected closeDrill(): void {
    if (!this.drill()) return;
    this.drill.set(null);
    this.announcement.set(`Slide ${this.index() + 1} of ${this.slides().length}: ${this.slide().title}`);
    const name = this.drillTrigger;
    this.drillTrigger = null;
    afterNextRender(() => {
      const stage = this.stage().nativeElement;
      const bar = name ? stage.querySelector<HTMLElement>(`[aria-label="${CSS.escape(name)}"]`) : null;
      (bar ?? stage).focus();
    }, { injector: this.injector });
  }

  protected retryDrill(): void {
    this.drillLoader.retry();
  }

  protected jumpLatest(): void {
    this.store.setRange(latestCompleteWeek(this.store.today(), this.store.dataThrough()));
  }

  protected exit(): void {
    if (this.doc.fullscreenElement) this.doc.exitFullscreen().catch(() => undefined);
    const target = this.router.parseUrl(this.router.url).queryParams['returnUrl'];
    const safe = typeof target === 'string' && target.startsWith('/') && !target.startsWith('//');
    this.router.navigateByUrl(safe ? target : FALLBACK_RETURN);
  }

  // ---- internals ----
  private escape(): void {
    if (this.help()) this.help.set(false);
    else if (this.drill()) this.closeDrill();
    else if (this.blank()) this.blank.set(false);
    else this.exit();
  }

  private matches(query: string): boolean {
    return typeof this.win.matchMedia === 'function' && this.win.matchMedia(query).matches;
  }

  private currentSlideEl(): HTMLElement | null {
    return this.stage().nativeElement.querySelector<HTMLElement>(':scope > app-deck-slide:not(.ghost), :scope > app-deck-drill');
  }

  /** The old slide slides out (from where a swipe left it) while the new one enters. */
  private leave(dragged: number): void {
    if (this.matches('(prefers-reduced-motion: reduce)')) return;
    this.currentSlideEl()?.style.removeProperty('transform');
    this.currentSlideEl()?.style.removeProperty('opacity');
    this.slideExit.start(this.slide().id, this.dir(), dragged);
  }

  private clickedControl(e: MouseEvent): boolean {
    const target = e.target instanceof Element ? e.target : null;
    const selected = this.win.getSelection()?.toString() ?? '';
    return !!target?.closest(NO_ADVANCE) || selected !== '';
  }

  private toggleFullscreen(): void {
    if (this.doc.fullscreenElement) this.doc.exitFullscreen().catch(() => undefined);
    else this.enterFullscreen();
  }

  /** Fullscreen is an enhancement: browsers refuse it without a user gesture, and the deck works windowed. */
  private enterFullscreen(): void {
    this.host.requestFullscreen?.().catch(() => this.fullscreen.set(false));
  }

  private setTheme(t: DeckTheme): void {
    this.theme.set(t);
    this.win.localStorage.setItem(THEME_KEY, t);
  }

  private initialTheme(): DeckTheme {
    // during the first navigation the router has not committed the URL yet
    const url = this.router.getCurrentNavigation()?.finalUrl ?? this.router.parseUrl(this.router.url);
    const fromUrl = url.queryParams['theme'];
    if (isTheme(fromUrl)) return fromUrl;
    const saved = this.win.localStorage.getItem(THEME_KEY);
    return isTheme(saved) ? saved : 'dark';
  }
}
