import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUpload } from '@ng-icons/lucide';
import { AuthService } from '../../core/auth.service';
import { DUR, prefersReducedMotion } from '../tickets/ui/motion';
import { SegmentOption, SegmentedComponent } from '../tickets/ui/segmented.component';
import { EditorialHomeComponent, Entrance } from './editorial-home.component';
import { greetingFor } from './editorial-model';
import { GlanceHomeComponent } from './glance/glance-home.component';
import { HomeFreshnessComponent } from './home-freshness.component';
import { HOME_MODES, HomeMode, isHomeMode, readHomeMode, writeHomeMode } from './home-mode';
import { HomePulseStore } from './home-pulse.store';
import { browserKey } from '../../core/edition';

const SEEN_KEY = browserKey('home_seen');

/** First visit this session gets the full entrance; coming back to Home only fades in. */
function firstVisitThisSession(): boolean {
  try {
    if (sessionStorage.getItem(SEEN_KEY)) return false;
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // storage unavailable (private mode): always animate
  }
  return true;
}

/**
 * Home, in the layout the user picked: Editorial (one sentence about last week, What changed beside it, the
 * team under it) or Glance (tiles and lists). Both read one HomePulseStore, provided here, so switching never
 * refetches. The switch keeps one place and one height in both modes (top right, over the first row on wider
 * screens, its own row on phones); each layout carries its own header, so a switch crossfades without movement.
 */
@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [DatePipe, RouterLink, NgIcon, SegmentedComponent, HomeFreshnessComponent, EditorialHomeComponent, GlanceHomeComponent],
  providers: [HomePulseStore, provideIcons({ lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="home" [attr.data-mode]="mode()">
      <div class="bar">
        <tk-segmented class="mode" label="Home layout" [stretch]="true" [options]="modes" [value]="mode()" (change)="choose($event)" />
      </div>

      <div class="stage">
        @if (shows('editorial')) {
          <div class="layer ed" [class]="motionClass('editorial')" [attr.aria-hidden]="leaving() === 'editorial' || null">
            <div class="dateline" [class]="editorialEntrance === 'none' ? '' : editorialEntrance">
              <p class="today"><span>
                <span class="hello">{{ greeting }}@if (name()) {<span class="name">, {{ name() }}</span>}.</span>
                <span class="long"> {{ store.today() | date: 'EEEE, d MMMM' }}</span><span class="short"> {{ store.today() | date: 'EEE d MMM' }}</span>
              </span></p>
              <div class="fresh">
                @if (store.showTickets()) {
                  <app-home-freshness [sources]="store.sources()" [error]="store.sourcesError()" [today]="store.today()" (retry)="store.retry()" />
                }
                @if (upload()) {
                  <a class="up press" routerLink="/tickets/settings" [queryParams]="uploadParams" aria-label="Upload export">
                    <ng-icon name="lucideUpload" size="14" aria-hidden="true" />Upload
                  </a>
                }
              </div>
            </div>
            <app-home-editorial [entrance]="editorialEntrance" />
          </div>
        }
        @if (shows('glance')) {
          <app-home-glance class="layer gl" [class]="motionClass('glance')" [attr.aria-hidden]="leaving() === 'glance' || null" />
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; container: home / inline-size; }
    /* no overflow clipping here: focus rings, row hover fills and the primary button's glow sit on Home's edges */
    .home { --bar-h: 32px; --mode-w: 184px; position: relative; max-width: 1180px; margin: 0 auto; }
    p { margin: 0; }
    .bar { position: absolute; top: 0; right: 0; z-index: 2; display: flex; align-items: center; height: var(--bar-h); }
    .mode { width: var(--mode-w); --ta-ctl-h: 32px; }
    .stage { position: relative; }
    .layer { display: block; min-width: 0; }
    /* each layout keeps the switch's corner free: Editorial beside its dateline, Glance above its header */
    .gl { padding-top: calc(var(--bar-h) + var(--s6)); }
    .dateline {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--s4);
      margin-bottom: var(--s6); padding-right: calc(var(--mode-w) + var(--s4));
    }
    .today { display: flex; align-items: center; min-width: 0; min-height: var(--bar-h); color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .hello { color: var(--ink-2); }
    .short { display: none; }
    .fresh { display: flex; align-items: center; gap: var(--s4); flex: none; min-height: var(--bar-h); }
    .up {
      display: inline-flex; align-items: center; gap: var(--s1); min-height: 32px; color: var(--ink-3);
      font-size: var(--t-small); line-height: 1.45; transition: color var(--dur-1) var(--ease-out);
    }
    .up ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .up:focus-visible { border-radius: var(--r1); }
    /* first visit rises in with the page; coming back fades; a switch crossfades the two layouts:
       the old one clears quickly on top while the new one fades in a beat later, so they never pile up */
    .rise { animation: enter-rise var(--dur-3) var(--ease-out) backwards; }
    .fade { animation: enter-fade 200ms var(--ease-out) backwards; }
    .arrive { animation: enter-fade var(--dur-3) var(--ease-out) 80ms backwards; }
    .leaving {
      position: absolute; top: 0; left: 0; right: 0; z-index: 1; pointer-events: none;
      animation: mode-out var(--dur-1) var(--ease-out) forwards;
    }
    @keyframes mode-out { to { opacity: 0; } }
    @media (hover: hover) {
      .up:hover { color: var(--ink); }
      .up:hover ng-icon { transform: translateY(-1px); }
    }
    @media (pointer: coarse) {
      .home { --bar-h: 44px; }
      .up { min-height: 44px; }
    }
    /* phones: the switch takes its own row at the top; the dateline under it wraps the data line
       to a second line when both no longer fit */
    @container home (max-width: 600px) {
      .bar { position: static; justify-content: flex-end; margin-bottom: var(--s3); }
      .gl { padding-top: var(--s2); }
      .dateline { padding-right: 0; margin-bottom: var(--s5); column-gap: var(--s3); }
      .today { min-height: 0; padding-block: var(--s1); }
      .fresh { min-height: 0; }
      .name, .long, .up { display: none; }
      .short { display: inline; }
    }
  `,
})
export class DashboardComponent {
  protected readonly store = inject(HomePulseStore);
  private readonly auth = inject(AuthService);

  protected readonly modes: SegmentOption[] = HOME_MODES.map((m) => ({ ...m }));
  protected readonly mode = signal<HomeMode>(readHomeMode());
  /** The layout fading out after a switch (kept on top of the new one for one beat). */
  protected readonly leaving = signal<HomeMode | null>(null);
  /** The layout fading in after a switch. */
  private readonly arrived = signal<HomeMode | null>(null);
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;

  /** Read when an Editorial layer is created: rise on the first visit this session, fade on a return, none when switched in. */
  protected editorialEntrance: Entrance = firstVisitThisSession() ? 'rise' : 'fade';

  protected readonly uploadParams = { section: 'sources' };
  protected readonly greeting = greetingFor(new Date().getHours());
  /** The full name (never one token of it: the first token is the surname for many names). */
  protected readonly name = computed(() => this.auth.user()?.full_name?.trim() ?? '');
  /** The header's Upload link steps aside when the notice or the no-data panel already offers one. */
  protected readonly upload = computed(
    () => this.store.showTickets() && !this.store.notice() && this.store.state() !== 'nodata',
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.leaveTimer && clearTimeout(this.leaveTimer));
  }

  protected shows(mode: HomeMode): boolean {
    return this.mode() === mode || this.leaving() === mode;
  }

  /** Motion class for a mode's layer after a switch: leaving on top, or arriving a beat later. */
  protected motionClass(mode: HomeMode): string {
    if (this.leaving() === mode) return 'leaving';
    return this.arrived() === mode ? 'arrive' : '';
  }

  protected choose(value: string): void {
    if (!isHomeMode(value) || value === this.mode()) return;
    writeHomeMode(value);
    const from = this.mode();
    if (value === 'editorial' && this.leaving() !== 'editorial') this.editorialEntrance = 'none';
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
    const animate = !prefersReducedMotion();
    this.leaving.set(animate ? from : null);
    this.arrived.set(animate ? value : null);
    this.mode.set(value);
    if (!animate) return;
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null;
      this.leaving.set(null);
    }, DUR[2]);
  }
}
