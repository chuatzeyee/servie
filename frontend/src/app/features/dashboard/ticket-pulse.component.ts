import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUpload } from '@ng-icons/lucide';
import { TicketSystemService } from '../../core/ticket-system.service';
import { CountUpDirective } from '../../core/count-up.directive';
import { emptyCopy } from '../tickets/brief/brief-model';
import { rangeLabel } from '../tickets/state/period';
import { fmtInt } from '../tickets/ui/chart-math';
import { bandText, channelFacts, headlineClauses } from './editorial-model';
import { FigTextComponent } from './fig-text.component';
import { HomePulseStore, WEEK_LOAD_ERROR } from './home-pulse.store';
import { PulseActionsComponent } from './pulse-actions.component';
import { briefParams, eyebrow, homeLinks, weekName, weekOf } from './pulse-model';
import { WeekBarsComponent } from './week-bars.component';

const SKELETON_BARS = [48, 52, 61, 66, 55, 82, 60, 62];

/**
 * Editorial summary: the week's total opens one plain sentence (the change and the usual range), the eight
 * weeks around it, the two channels and what to do next. Loading keeps every block where its content lands.
 * Every stat figure, in the sentence too, is set in the figure face; the total counts up only on an animated entrance.
 */
@Component({
  selector: 'app-ticket-pulse',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, NgIcon, CountUpDirective, FigTextComponent, PulseActionsComponent, WeekBarsComponent],
  providers: [provideIcons({ lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="pulse" aria-labelledby="ed-week-h" [attr.aria-busy]="state() === 'loading'">
      @if (state() !== 'nodata') {<p class="kicker enter" style="--i: 1">{{ kicker() }}</p>}
      @switch (state()) {
        @case ('ready') {
          @if (store.insight(); as d) {
            <div class="lede enter" style="--i: 1" [class.busy]="store.refreshing()">
              <h1 id="ed-week-h" class="headline">
                @if (animate()) {<span class="hero" aria-hidden="true" [appCountUp]="d.totals.total" [countUpFrom]="0"></span>}
                @else {<span class="hero" aria-hidden="true">{{ fmt(d.totals.total) }}</span>}
                <span class="visually-hidden">{{ fmt(d.totals.total) }} </span>
                <span class="sent">@for (c of clauses(); track $index) {<span class="cl" [class.warn]="c.tone === 'warn'"><app-fig-text [text]="c.text" /></span>{{ $last ? '' : ' ' }}}</span>
              </h1>
            </div>
            <ng-container *ngTemplateOutlet="chart" />
            <div class="facts enter" style="--i: 3" [class.busy]="store.refreshing()">
              @for (f of facts(); track f.dataset) {
                <a class="fact press" routerLink="/tickets/brief" [queryParams]="f.params" [attr.aria-label]="f.aria">
                  <span><span class="fig">{{ fmt(f.value) }}</span> {{ f.noun }}</span>
                  @if (f.change.length) {<span class="chg" [attr.data-tone]="f.tone"><app-fig-text [text]="f.change" /></span>}
                </a>
              }
            </div>
          }
        }
        @case ('empty') {
          <div class="lede enter" style="--i: 1">
            <h1 id="ed-week-h" class="headline">{{ empty()?.title }}</h1>
            <p class="why">{{ empty()?.text }}</p>
          </div>
          <ng-container *ngTemplateOutlet="chart" />
        }
        @case ('loading') {
          <h1 id="ed-week-h" class="visually-hidden">Last week's tickets</h1>
          <p class="visually-hidden" role="status">Loading last week's tickets</p>
          <div class="lede sk-lede" aria-hidden="true"><span class="sk fig-sk"></span><span class="sk ln"></span><span class="sk ln"></span><span class="sk ln short"></span></div>
          <div class="plot sk-plot" aria-hidden="true">
            <div class="sk-cols">@for (h of skBars; track $index) {<span class="sk" [style.height.%]="h"></span>}</div>
          </div>
          <div class="facts" aria-hidden="true"><span class="sk fact-sk"></span><span class="sk fact-sk"></span></div>
        }
        @case ('error') {
          <div class="lede" role="alert">
            <h1 id="ed-week-h" class="headline">{{ loadError }}.</h1>
            @if (store.errorDetail(); as why) {<p class="why">{{ why }}</p>}
            <button type="button" class="retry press" (click)="store.retry()">Retry</button>
          </div>
        }
        @case ('nodata') {
          <div class="lede" role="status">
            <h1 id="ed-week-h" class="headline">No tickets yet</h1>
            <p class="why">{{ ticketSystem.directUpload() ? 'Upload a ServiceNow incident or walk-up export (.xlsx)' : 'Upload an export from your ticket system' }} to see last week here.</p>
            <a class="btn btn-primary press upload" routerLink="/tickets/settings" [queryParams]="uploadParams">
              <ng-icon name="lucideUpload" size="16" aria-hidden="true" />Upload export
            </a>
          </div>
        }
      }
      @if (links(); as l) {
        @if (state() !== 'nodata' && state() !== 'error') {<app-pulse-actions class="acts enter" style="--i: 3" [links]="l" />}
      }
    </section>

    <ng-template #chart>
      @if (store.insight(); as d) {
        @if (d.spark.length) {
          <app-week-bars class="plot enter" style="--i: 2" [class.busy]="store.refreshing()" [spark]="d.spark" [normal]="d.totals.normal"
            [current]="week()!.from" [currentLabel]="currentLabel()" [animate]="animate()" (pick)="openWeek($event)" />
          <p class="cap enter" style="--i: 2"><span>Tickets per week, without alerts and facilities.</span>
            @if (band().length) {<span><app-fig-text [text]="band()" /></span>}</p>
        }
      }
    </ng-template>
  `,
  styles: `
    :host { display: block; min-width: 0; container: pulse / inline-size; }
    p, h1 { margin: 0; }
    .pulse {
      display: grid; grid-template-columns: minmax(0, 1fr); row-gap: var(--s5); --plot-h: 112px;
      grid-template-areas: "kicker" "lede" "plot" "cap" "facts" "acts";
    }
    /* the week names the card, styled like every card title on Home */
    .kicker {
      grid-area: kicker; margin-bottom: calc(var(--s2) - var(--s5));
      color: var(--ink); font-size: 15px; font-weight: 600; letter-spacing: -0.005em; line-height: 1.3;
    }
    .lede { grid-area: lede; min-width: 0; }
    .plot { grid-area: plot; min-width: 0; }
    .cap { grid-area: cap; margin-top: calc(var(--s2) - var(--s5)); color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .cap span { display: block; text-wrap: pretty; }
    /* hairlines split the card: the week and its chart, the two channels, what to do next */
    .facts, .acts { padding-top: var(--s4); border-top: 1px solid var(--line-soft); }
    .facts { grid-area: facts; display: flex; flex-wrap: wrap; gap: var(--s3) var(--s6); }
    .acts { grid-area: acts; }
    .headline { color: var(--ink); font-size: 21px; font-weight: 500; line-height: 1.35; letter-spacing: -0.012em; }
    .hero {
      display: block; margin: 0 0 var(--s2) -0.04em; color: var(--ink);
      font-family: var(--font-figure); font-size: 56px; font-weight: var(--w-figure); line-height: 1; letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
    }
    /* one clause per line: the sentence breaks only between its phrases */
    .cl { display: block; }
    .cl.warn { color: var(--warn); }
    .fact { flex: 1 1 0; display: flex; flex-direction: column; color: var(--ink); font-size: var(--t-body); line-height: 1.5; border-radius: var(--r1); }
    .fig { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .chg { color: var(--ink-3); }
    .chg[data-tone='up'] { color: var(--warn); }
    .chg[data-tone='down'] { color: var(--ok); }
    .why { margin-top: var(--s2); max-width: 52ch; color: var(--ink-2); font-size: var(--t-body); line-height: 1.5; }
    .retry {
      display: inline-flex; align-items: center; min-height: 36px; margin-top: var(--s2); padding: 0; border: 0; background: none;
      color: var(--duty); font: inherit; font-size: var(--t-body); cursor: pointer; transition: color var(--dur-1) var(--ease-out);
    }
    .upload { margin-top: var(--s4); }
    .busy { opacity: 0.55; transition: opacity var(--dur-2) var(--ease-out); }
    .sk { display: block; border-radius: var(--r1); background: var(--raise); }
    .sk-lede { display: flex; flex-direction: column; gap: 12px; }
    .fig-sk { width: 150px; height: 56px; margin-bottom: 2px; }
    .ln { width: 92%; height: 20px; }
    .ln.short { width: 70%; }
    .sk-plot { height: calc(var(--plot-h) + 25px); padding-bottom: 25px; }
    .sk-cols { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; align-items: end; height: 100%; border-bottom: 1px solid var(--line); }
    .sk-cols .sk { width: min(20px, 56%); justify-self: center; border-radius: 3px 3px 0 0; }
    .fact-sk { width: 110px; height: 45px; }
    @media (hover: hover) {
      .fact:hover > span:first-child { text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 4px; }
      .retry:hover { color: var(--duty-hover); }
    }
    @media (prefers-reduced-motion: no-preference) {
      .sk { animation: sk-pulse 1.4s ease-in-out infinite; }
    }
    @keyframes sk-pulse { 50% { opacity: 0.5; } }
    /* desktop sizes from a 480px column; the chart sits under the sentence until there is room beside it */
    @container pulse (min-width: 480px) {
      .pulse { --plot-h: 132px; }
      .fact { flex: 0 1 auto; }
      .headline { font-size: 24px; line-height: 1.3; }
      .hero { font-size: 72px; margin-bottom: var(--s3); }
      .fig-sk { width: 170px; height: 72px; }
      .ln { height: 24px; }
    }
    @container pulse (min-width: 520px) {
      .pulse {
        grid-template-columns: minmax(min-content, 5fr) minmax(0, 4fr); column-gap: var(--s5); --plot-h: 152px;
        grid-template-areas: "kicker kicker" "lede plot" "lede cap" "facts facts" "acts acts";
      }
      .plot { align-self: end; }
      .cap { align-self: start; }
      .cl { white-space: nowrap; }
    }
  `,
})
export class TicketPulseComponent {
  protected readonly ticketSystem = inject(TicketSystemService);
  protected readonly store = inject(HomePulseStore);
  private readonly router = inject(Router);
  /** First visit: the total counts up and the bars grow. Coming back or switching in shows them settled. */
  readonly animate = input(true);

  protected readonly fmt = fmtInt;
  protected readonly skBars = SKELETON_BARS;
  protected readonly uploadParams = { section: 'sources' };
  protected readonly loadError = WEEK_LOAD_ERROR;
  protected readonly state = this.store.state;
  protected readonly week = this.store.week;

  protected readonly kicker = computed(() => {
    const w = this.week();
    return this.store.insight()?.period.label ?? (w ? rangeLabel(w) : 'Checking the latest data');
  });
  protected readonly currentLabel = computed(() => {
    const w = this.week();
    return !w || eyebrow(w, this.store.today()) === 'Last week' ? 'Last week' : weekName(w.from);
  });
  protected readonly clauses = computed(() => {
    const d = this.store.insight();
    const w = this.week();
    return d && w ? headlineClauses(d, w, this.store.today()) : [];
  });
  /** The two channels, each opening the Brief scoped to it (this replaces the old scope switch). */
  protected readonly facts = computed(() => {
    const d = this.store.insight();
    const w = this.week();
    return d && w ? channelFacts(d).map((f) => ({ ...f, params: briefParams(w, f.dataset) })) : [];
  });
  protected readonly band = computed(() => bandText(this.store.insight()?.totals.normal ?? null));
  protected readonly links = computed(() => {
    const w = this.week();
    return w ? homeLinks(w, '') : null;
  });
  protected readonly empty = computed(() => {
    const d = this.store.insight();
    return d ? emptyCopy(d, '') : null;
  });

  protected openWeek(monday: string): void {
    void this.router.navigate(['/tickets/brief'], { queryParams: briefParams(weekOf(monday), '') });
  }
}
