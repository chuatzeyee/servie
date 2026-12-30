import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CountUpDirective } from '../../../core/count-up.directive';
import { fmtInt } from '../../tickets/ui/chart-math';
import { prefersReducedMotion } from '../../tickets/ui/motion';
import { HomePulseStore } from '../home-pulse.store';
import { weekName } from '../pulse-model';
import { GlanceData } from './glance-data';
import { Tile, backlogAria, backlogTip, channelTile, lastUploadText, openStateParams, totalTile } from './glance-model';

let nextId = 0;

/**
 * Four equal tiles in one strip: tickets, walk-ups, incidents and open now. Each has one figure, one change and
 * one tiny trend; detail waits in a tooltip (hover over 300ms, or keyboard focus). The three counts open the Brief.
 * Open now opens its breakdown instead: Explore filters one state at a time, so each open state is a link.
 */
@Component({
  selector: 'app-glance-tiles',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, CountUpDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:click)': 'outside($event)' },
  template: `
    @switch (store.state()) {
      @case ('loading') {
        <p class="visually-hidden" role="status">Loading last week's tickets</p>
        <div class="tiles" aria-hidden="true">
          @for (i of four; track i) {<div class="tile"><span class="sk l"></span><span class="sk f"></span><span class="sk c"></span><span class="sk s"></span></div>}
        </div>
      }
      @default {
        <section class="tiles" [class.busy]="store.refreshing()" [attr.aria-label]="label()">
          @for (t of tiles(); track t.key; let i = $index) {
            <a class="tile" [style.--i]="i" routerLink="/tickets/brief" [queryParams]="t.params" [class.hushed]="hushed() === t.key"
              [attr.aria-label]="t.aria" [attr.aria-describedby]="id + t.key"
              (keydown.escape)="hushed.set(t.key)" (focusout)="hushed.set(null)" (mouseleave)="hushed.set(null)">
              <span class="tip" role="tooltip" [id]="id + t.key">
                @for (r of t.tip; track r.label) {<ng-container *ngTemplateOutlet="tipRow; context: { $implicit: r }" />}
              </span>
              <span class="t-label">{{ t.label }}</span>
              @if (t.value === null) {<span class="fig nil">No data</span>}
              @else if (data.entrance) {<span class="fig" aria-hidden="true" [appCountUp]="t.value" [countUpFrom]="0"></span>}
              @else {<span class="fig" aria-hidden="true">{{ fmt(t.value) }}</span>}
              <span class="chg" [attr.data-tone]="t.change.tone">{{ t.change.text }}@if (t.flag) {<span class="flag"> {{ t.flag }}</span>}</span>
              <span class="spark" [style.--c]="t.color" aria-hidden="true">
                @if (t.spark; as s) {
                  <svg viewBox="0 0 100 36" preserveAspectRatio="none" focusable="false"><path [attr.d]="s.d" /></svg>
                  <i class="end" [style.top.%]="s.end"></i>
                } @else {<i class="sk s"></i>}
              </span>
            </a>
          }
          <div #open class="tile open" style="--i: 3" [class.pinned]="pinned()" [class.hushed]="hushed() === 'open'"
            (keydown.escape)="escape()" (focusout)="leave($event)" (mouseleave)="hushed.set(null)">
            @if (data.backlog(); as b) {
              <button #hit type="button" class="hit" [attr.aria-expanded]="pinned()" [attr.aria-controls]="id + 'open'"
                [attr.aria-label]="aria()" (click)="toggle()"></button>
              <span class="t-label" aria-hidden="true">Open now</span>
              @if (data.entrance) {<span class="fig" aria-hidden="true" [appCountUp]="b.open" [countUpFrom]="0"></span>}
              @else {<span class="fig" aria-hidden="true">{{ fmt(b.open) }}</span>}
              <span class="chg old" [class.none]="!b.overMonth" aria-hidden="true">
                @if (b.overMonth) {<span class="n">{{ fmt(b.overMonth) }}</span> over a month} @else {None over a month}
              </span>
              <span class="age" aria-hidden="true">
                <i class="young" [style.flex-grow]="b.open - b.overMonth"></i>
                @if (b.overMonth) {<i class="aged" [style.flex-grow]="b.overMonth"></i>}
              </span>
              <div #menu class="tip menu" [id]="id + 'open'">
                @for (r of openTip(); track r.label) {<ng-container *ngTemplateOutlet="tipRow; context: { $implicit: r }" />}
                @if (b.states.length) {
                  <span class="t-head">Oldest first in Explore</span>
                  @for (s of b.states; track s.label) {
                    <a class="tr go" routerLink="/tickets/explore" [queryParams]="stateLink(s.label)"
                      [attr.aria-label]="s.label + ', ' + s.count + ' open tickets, oldest first in Explore'"><span>{{ s.label }}</span><b>{{ fmt(s.count) }}</b></a>
                  }
                }
              </div>
            } @else if (data.backlogError()) {
              <span class="t-label">Open now</span>
              <p class="err">{{ data.backlogError() }}</p>
              <button type="button" class="retry" (click)="data.retryBacklog()">Retry</button>
            } @else {
              <span class="t-label">Open now</span><span class="sk f"></span><span class="sk c"></span><span class="sk s"></span>
            }
          </div>
        </section>
      }
    }

    <ng-template #tipRow let-r>
      <span class="tr"><span>{{ r.label }}</span>
        <span class="tv" [class.txt]="r.text"><b>{{ r.value }}</b>@if (r.to) {<span class="to"> to </span><b>{{ r.to }}</b>}</span>
      </span>
    </ng-template>
  `,
  styles: `
    :host { display: block; min-width: 0; container: tiles / inline-size; }
    p { margin: 0; }
    .tiles {
      position: relative; z-index: 2; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
      transition: opacity var(--dur-2) ease-out, border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .tile {
      position: relative; display: flex; flex-direction: column; min-width: 0; padding: var(--s4); color: var(--ink);
      border-left: 1px solid var(--line); transition: background-color var(--dur-1) var(--ease-out);
    }
    .tile:first-child { border-left: 0; border-radius: 13px 0 0 13px; }
    .tile:last-child { border-radius: 0 13px 13px 0; }
    a.tile:focus-visible, .hit:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .t-label { color: var(--ink-2); font-size: 15px; font-weight: 500; line-height: 1.3; }
    .fig, .chg, .tr b, .n {
      font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em;
    }
    .fig { margin-top: var(--s2); font-family: var(--font-figure); font-weight: var(--w-figure); font-size: var(--g-fig, 40px); line-height: 1; letter-spacing: -0.02em; white-space: nowrap; }
    .fig.nil { color: var(--ink-3); font-family: var(--font-ui); font-size: 15px; font-weight: 500; line-height: var(--g-fig, 40px); }
    .chg { min-height: 1.3em; margin: var(--s2) 0 var(--s4); color: var(--ink-3); font-size: 15px; line-height: 1.3; }
    .chg[data-tone='up'], .chg.old { color: var(--warn); }
    .chg[data-tone='down'] { color: var(--ok); }
    .chg.old { font-family: var(--font-ui); font-weight: 500; letter-spacing: 0; }
    .chg.none { color: var(--ink-3); }
    .flag { font-family: var(--font-ui); font-weight: 500; letter-spacing: 0; }
    .spark, .age { display: block; position: relative; height: var(--g-spark, 36px); margin-top: auto; }
    .spark svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .spark path {
      fill: none; stroke: var(--c); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke;
    }
    .end {
      position: absolute; right: -4px; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%;
      background: var(--c); box-shadow: 0 0 0 2px var(--panel);
    }
    .age { display: flex; align-items: flex-end; gap: 2px; }
    .age i { display: block; min-width: 4px; height: 8px; border-radius: 999px; }
    .young { background: var(--ink-4); }
    .aged { background: var(--warn); }
    .hit { position: absolute; inset: 0; z-index: 1; padding: 0; border: 0; border-radius: inherit; background: none; cursor: pointer; }
    .tip {
      position: absolute; z-index: 5; top: calc(100% + 8px); left: 12px; display: grid; gap: 4px; min-width: 220px;
      padding: var(--s2) var(--s3); border: 1px solid var(--line-strong); border-radius: var(--r1); background: var(--raise);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); color: var(--ink-3); font-size: 13px; line-height: 1.4;
      opacity: 0; visibility: hidden; transform: translateY(-4px); pointer-events: none;
      transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out), visibility var(--dur-2);
    }
    .tile:last-child .tip { left: auto; right: 12px; }
    .tr { display: flex; justify-content: space-between; gap: var(--s3); white-space: nowrap; }
    .tr b { color: var(--ink); font-size: 13px; }
    .txt b { font-family: var(--font-ui); font-weight: 500; letter-spacing: 0; }
    .menu { z-index: 6; pointer-events: auto; scroll-margin-bottom: calc(var(--above-nav, 0px) + 12px); }
    .menu::before { content: ''; position: absolute; left: 0; right: 0; top: -10px; height: 10px; }
    .t-head { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--ink-2); font-weight: 600; }
    .go { align-items: center; min-height: 30px; margin: 0 -8px; padding: 0 8px; border-radius: 6px; color: var(--duty-hover); font-weight: 600; }
    .go:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    a.tile:focus-visible .tip, .open:has(:focus-visible) .tip, .open.pinned .tip { opacity: 1; visibility: visible; transform: none; }
    .tiles .tile.hushed .tip { opacity: 0; visibility: hidden; }
    .err { margin-top: var(--s2); color: var(--ink-2); font-size: 13px; line-height: 1.4; }
    .retry {
      align-self: flex-start; min-height: 32px; margin-top: 4px; padding: 0; border: 0; background: none;
      color: var(--duty); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .sk { display: block; border-radius: var(--r1); background: var(--raise); }
    .sk.l { width: 45%; height: 15px; }
    .sk.f { width: 60%; height: var(--g-fig, 40px); margin-top: var(--s2); }
    .sk.c { width: 35%; height: 15px; margin: var(--s2) 0 var(--s4); }
    .sk.s { height: 100%; opacity: 0.6; }
    .tile > .sk.s { height: var(--g-spark, 36px); margin-top: auto; }
    .busy { opacity: 0.55; }
    @media (hover: hover) {
      .tiles:hover { border-color: var(--line-strong); box-shadow: var(--neu-raised-hover); }
      a.tile:hover, .open:has(.hit):hover { background: var(--raise); }
      .tile:hover .tip { opacity: 1; visibility: visible; transform: none; transition-delay: 300ms; }
      .go:hover { background: var(--panel); }
      .retry:hover { color: var(--duty-hover); }
    }
    @media (pointer: coarse) { .go, .retry { min-height: 44px; } }
    @media (prefers-reduced-motion: no-preference) {
      a.tile, .tile.open { animation: g-rise var(--dur-3) var(--ease-out) backwards; animation-delay: calc(60ms + var(--i, 0) * 40ms); }
      .spark svg { animation: g-draw var(--dur-4) var(--ease-out) backwards; animation-delay: calc(200ms + var(--i, 0) * 40ms); }
      .end { animation: g-pop var(--dur-2) var(--ease-out) backwards; animation-delay: calc(760ms + var(--i, 0) * 40ms); }
      .age i { transform-origin: left; animation: g-grow var(--dur-3) var(--ease-out) backwards; animation-delay: 320ms; }
      .sk { animation: g-pulse 1.4s ease-in-out infinite; }
      :host-context(.g-calm) a.tile, :host-context(.g-calm) .tile.open { animation: g-fade 200ms ease-out backwards; }
      :host-context(.g-calm) .spark svg, :host-context(.g-calm) .end, :host-context(.g-calm) .age i { animation: none; }
    }
    @keyframes g-rise { from { opacity: 0; transform: translateY(8px); } }
    @keyframes g-fade { from { opacity: 0; } }
    @keyframes g-draw { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
    @keyframes g-pop { from { opacity: 0; transform: scale(0.6); } }
    @keyframes g-grow { from { transform: scaleX(0); } }
    @keyframes g-pulse { 50% { opacity: 0.5; } }
    @container tiles (max-width: 680px) {
      .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .tile:nth-child(odd) { border-left: 0; }
      .tile:nth-child(n + 3) { border-top: 1px solid var(--line); }
      .tile:nth-child(1) { border-radius: 13px 0 0 0; }
      .tile:nth-child(2) { border-radius: 0 13px 0 0; }
      .tile:nth-child(3) { border-radius: 0 0 0 13px; }
      .tile:nth-child(4) { border-radius: 0 0 13px 0; }
      .tile:nth-child(even) .tip { left: auto; right: 12px; }
    }
    @container tiles (max-width: 480px) {
      .tiles { --g-fig: 30px; --g-spark: 30px; }
      .tile { padding: var(--s3); }
      .t-label { font-size: 13px; }
      .fig { margin-top: var(--s1); }
      .chg, .sk.c { margin: var(--s1) 0 var(--s3); }
      .tip { min-width: 200px; }
    }
  `,
})
export class GlanceTilesComponent {
  protected readonly store = inject(HomePulseStore);
  protected readonly data = inject(GlanceData);

  protected readonly id = `g-tip-${++nextId}-`;
  protected readonly four = [0, 1, 2, 3];
  protected readonly fmt = fmtInt;
  protected readonly stateLink = openStateParams;
  protected readonly pinned = signal(false);
  private readonly openTile = viewChild<ElementRef<HTMLElement>>('open');
  private readonly hit = viewChild<ElementRef<HTMLButtonElement>>('hit');
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');

  protected readonly label = computed(() => {
    const w = this.store.week();
    return w ? `${weekName(w.from)} in numbers` : 'Last week in numbers';
  });
  protected readonly tiles = computed<Tile[]>(() => {
    const ins = this.store.insight();
    const w = this.store.week();
    if (!ins || !w) return [];
    return [
      totalTile(ins, w),
      channelTile(ins, 'interaction', w, this.data.walkups.data()),
      channelTile(ins, 'incident', w, this.data.incidents.data()),
    ];
  });
  private readonly lastUpload = computed(() => lastUploadText(this.store.sources()));
  protected readonly openTip = computed(() => {
    const b = this.data.backlog();
    return b ? backlogTip(b, this.lastUpload()) : [];
  });
  protected readonly aria = computed(() => {
    const b = this.data.backlog();
    return b ? backlogAria(b, this.lastUpload()) : '';
  });

  /** The tile whose tooltip Escape dismissed; it stays hidden until the pointer or focus leaves that tile. */
  protected readonly hushed = signal<string | null>(null);

  protected toggle(): void {
    this.hushed.set(null);
    this.pinned.set(!this.pinned());
    // On a phone the panel opens below the fold: bring its links into view, clear of the bottom bar.
    if (this.pinned()) this.menu()?.nativeElement.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  protected escape(): void {
    if (this.pinned()) this.close(true);
    else this.hushed.set('open');
  }

  protected leave(event: FocusEvent): void {
    const tile = this.openTile()?.nativeElement;
    if (tile && !tile.contains(event.relatedTarget as Node | null)) this.hushed.set(null);
  }

  protected close(refocus: boolean): void {
    if (!this.pinned()) return;
    this.pinned.set(false);
    if (refocus) this.hit()?.nativeElement.focus();
  }

  protected outside(event: Event): void {
    const tile = this.openTile()?.nativeElement;
    if (this.pinned() && tile && !tile.contains(event.target as Node)) this.close(false);
  }
}
