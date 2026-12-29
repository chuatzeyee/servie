import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtInt } from '../../tickets/ui/chart-math';
import { HomePulseStore } from '../home-pulse.store';
import { weekName } from '../pulse-model';
import { dayCols } from './glance-model';

let nextId = 0;

/**
 * The week day by day: one bar per day with the comparison week's same weekday as a short marker behind it,
 * the count under the plot, and each day opening that day in the Brief.
 */
@Component({
  selector: 'app-glance-days',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" [class.busy]="store.refreshing()" [attr.aria-labelledby]="id + 'h'">
      <header class="card-h">
        <h2 [id]="id + 'h'">Day by day</h2>
        @if (prevLabel(); as p) {<span class="key"><i aria-hidden="true"></i>{{ p }}</span>}
      </header>
      @if (cols().length) {
        <div class="chart">
          @for (c of cols(); track c.key; let i = $index) {
            <a class="day" [style.--i]="i" routerLink="/tickets/brief" [queryParams]="c.params" [attr.aria-label]="c.aria"
              [class.hushed]="hushed() === c.key" (keydown.escape)="hushed.set(c.key)" (focusout)="hushed.set(null)" (mouseleave)="hushed.set(null)">
              <span class="plot" aria-hidden="true">
                @if (c.ph !== null) {<i class="prev" [style.bottom.%]="c.ph"></i>}
                <i class="bar" [class.part]="c.partial" [style.height.%]="c.h"></i>
                @if (c.prev !== null || c.partial) {
                  <span class="tip">
                    @if (c.prev !== null) {<span class="tr"><span>{{ prevLabel() }}</span><b>{{ fmt(c.prev) }}</b></span>}
                    @if (c.partial) {<span>Data incomplete</span>}
                  </span>
                }
              </span>
              <span class="d-val" aria-hidden="true">{{ fmt(c.total) }}</span>
              <span class="d-lbl" aria-hidden="true">{{ c.dow }}<span class="d-num"> {{ c.dnum }}</span></span>
            </a>
          }
        </div>
      } @else {
        <div class="chart" aria-hidden="true">
          @for (h of skeleton; track $index) {
            <span class="day"><span class="plot"><i class="bar sk" [style.height.%]="h"></i></span><i class="sk val"></i><i class="sk lbl"></i></span>
          }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; container: days / inline-size; }
    h2 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 600; letter-spacing: -0.005em; line-height: 1.3; }
    .card {
      min-width: 0; padding: var(--g-pad, 24px); background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3);
      box-shadow: var(--neu-raised);
      transition: opacity var(--dur-2) ease-out, border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .card-h { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); min-height: 28px; }
    .key { display: inline-flex; align-items: center; gap: 8px; color: var(--ink-3); font-size: 13px; }
    .key i { width: 16px; height: 2px; border-radius: 1px; background: var(--ink-3); }
    .chart { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--s2); margin-top: var(--s3); }
    .day {
      display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; padding-bottom: 2px;
      border-radius: var(--r1); color: var(--ink);
    }
    .day:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .plot {
      position: relative; display: block; width: 100%; height: var(--g-plot, 120px); margin-bottom: var(--s2);
      box-shadow: inset 0 -1px 0 var(--line);
    }
    .bar, .prev { position: absolute; left: 0; right: 0; margin: 0 auto; }
    .bar {
      z-index: 1; bottom: 0; width: min(40px, 44%); min-height: 2px; border-radius: 4px 4px 0 0;
      background: var(--c-seq-4); transform-origin: bottom; transition: background-color var(--dur-1) var(--ease-out);
    }
    .bar.part { opacity: 0.5; }
    .prev { z-index: 0; width: calc(min(40px, 44%) + 12px); height: 2px; margin-bottom: -1px; border-radius: 1px; background: var(--ink-3); }
    .d-val { font-family: var(--font-mono); font-size: 15px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
    .d-lbl { color: var(--ink-3); font-size: 13px; line-height: 1.3; white-space: nowrap; }
    .tip {
      position: absolute; z-index: 5; bottom: calc(100% + 6px); left: 50%; display: grid; gap: 4px; padding: var(--s1) var(--s3);
      border: 1px solid var(--line-strong); border-radius: var(--r1); background: var(--raise); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      color: var(--ink-3); font-size: 13px; line-height: 1.4; white-space: nowrap; pointer-events: none;
      opacity: 0; visibility: hidden; transform: translate(-50%, 4px);
      transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out), visibility var(--dur-2);
    }
    .tr { display: flex; justify-content: space-between; gap: var(--s3); }
    .tr b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .day:first-child .tip { left: 0; transform: translate(0, 4px); }
    .day:last-child .tip { left: auto; right: 0; transform: translate(0, 4px); }
    .day:focus-visible .tip { opacity: 1; visibility: visible; transform: translate(-50%, 0); }
    .day:first-child:focus-visible .tip, .day:last-child:focus-visible .tip { transform: none; }
    .chart .day.hushed .tip { opacity: 0; visibility: hidden; }
    .sk { display: block; border-radius: var(--r1); background: var(--raise); }
    .bar.sk { border-radius: 4px 4px 0 0; }
    .sk.val { width: 26px; height: 15px; margin-top: 2px; }
    .sk.lbl { width: 34px; height: 12px; }
    .busy { opacity: 0.55; }
    @media (hover: hover) {
      .day:hover .bar:not(.sk) { background: var(--duty-hover); }
      .day:hover .tip { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition-delay: 300ms; }
      .day:first-child:hover .tip, .day:last-child:hover .tip { transform: none; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .card { animation: g-rise var(--dur-3) var(--ease-out) backwards; animation-delay: 310ms; }
      .bar { animation: g-grow var(--dur-3) var(--ease-out) backwards; animation-delay: calc(360ms + var(--i, 0) * 35ms); }
      .sk { animation: g-pulse 1.4s ease-in-out infinite; }
      :host-context(.g-calm) .card { animation: g-fade 200ms ease-out backwards; }
      :host-context(.g-calm) .bar { animation: none; }
    }
    @keyframes g-rise { from { opacity: 0; transform: translateY(8px); } }
    @keyframes g-fade { from { opacity: 0; } }
    @keyframes g-grow { from { transform: scaleY(0); } }
    @keyframes g-pulse { 50% { opacity: 0.5; } }
    @container days (max-width: 520px) {
      .card { --g-pad: 16px; --g-plot: 112px; }
      .chart { gap: 6px; }
      .d-num { display: none; }
    }
  `,
})
export class GlanceDaysComponent {
  protected readonly store = inject(HomePulseStore);

  protected readonly id = `g-days-${++nextId}-`;
  protected readonly fmt = fmtInt;
  protected readonly skeleton = [78, 70, 72, 68, 46, 6, 4];
  /** The day whose tooltip Escape dismissed, until the pointer or focus leaves it. */
  protected readonly hushed = signal<string | null>(null);

  protected readonly cols = computed(() => {
    const d = this.store.insight();
    return d ? dayCols(d) : [];
  });
  protected readonly prevLabel = computed(() => {
    const from = this.store.insight()?.totals.prev_from;
    return from ? weekName(from) : '';
  });
}
