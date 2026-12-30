import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert, lucideFileText, lucideMail, lucidePlay, lucideRotateCw, lucideTriangleAlert, lucideUpload,
} from '@ng-icons/lucide';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { AuthService } from '../../../core/auth.service';
import { HomeFreshnessComponent } from '../home-freshness.component';
import { HomePulseStore, WEEK_LOAD_ERROR } from '../home-pulse.store';
import { homeLinks, weekName } from '../pulse-model';
import { GlanceData } from './glance-data';
import { GlanceDaysComponent } from './glance-days.component';
import { GlanceListsComponent } from './glance-lists.component';
import { greeting, weekLine } from './glance-model';
import { GlanceTeamComponent } from './glance-team.component';
import { GlanceTilesComponent } from './glance-tiles.component';

/**
 * Home in Glance mode: one header that holds every action, four tiles (tickets, walk-ups, incidents, open now),
 * two one-line lists, the week day by day and one team line. No figure appears twice; detail waits in tooltips
 * and the Brief. Reads the dashboard's HomePulseStore (always scope All) plus GlanceData's extra requests.
 */
@Component({
  selector: 'app-home-glance',
  standalone: true,
  imports: [
    RouterLink, NgIcon, HomeFreshnessComponent, GlanceTilesComponent, GlanceListsComponent, GlanceDaysComponent,
    GlanceTeamComponent,
  ],
  providers: [
    GlanceData,
    provideIcons({ lucideCircleAlert, lucideFileText, lucideMail, lucidePlay, lucideRotateCw, lucideTriangleAlert, lucideUpload }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.g-calm]': '!entrance' },
  template: `
    <div class="glance">
      <header class="head">
        <h1 class="title">{{ greet }}@if (name()) {, <span class="name" [class.keep]="name().length <= keepName">{{ name() }}</span>}</h1>
        @if (store.showTickets()) {
          @if (store.state() !== 'nodata') {<p class="sub">{{ sub() }}</p>}
          <app-home-freshness class="data" [sources]="store.sources()" [error]="store.sourcesError()" [today]="store.today()"
            (retry)="store.retry()" />
        }
        @if (links(); as l) {
          @if (store.state() !== 'nodata') {
            <nav class="acts" aria-label="Last week">
              <a class="btn press a-report" routerLink="/tickets/reports" [queryParams]="l.report" aria-label="Weekly report">
                <ng-icon name="lucideMail" size="16" aria-hidden="true" /><span class="long">Weekly report</span><span class="short">Report</span>
              </a>
              <a class="btn press a-brief" routerLink="/tickets/brief" [queryParams]="l.brief" aria-label="Open Brief">
                <ng-icon name="lucideFileText" size="16" aria-hidden="true" /><span class="long">Open Brief</span><span class="short">Brief</span>
              </a>
              <a class="btn btn-primary press a-present" routerLink="/tickets/present" [queryParams]="l.present"
                [attr.aria-label]="'Present ' + weekLabel()">
                <ng-icon name="lucidePlay" size="16" aria-hidden="true" /><span class="long">Present {{ weekLabel() }}</span><span class="short">Present</span>
              </a>
            </nav>
          }
        }
      </header>

      @if (store.showTickets()) {
        @if (store.notice(); as n) {
          <div class="notice" role="status">
            <ng-icon name="lucideTriangleAlert" size="18" aria-hidden="true" />
            <p>{{ n }}</p>
            <a class="btn btn-sm press" routerLink="/tickets/settings" [queryParams]="upload">Upload export</a>
          </div>
        }

        @switch (store.state()) {
          @case ('error') {
            <div class="alert" role="alert">
              <ng-icon name="lucideCircleAlert" size="22" aria-hidden="true" />
              <div><h2>{{ loadError }}</h2>@if (store.errorDetail(); as why) {<p>{{ why }}</p>}</div>
              <button type="button" class="btn press" (click)="store.retry()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
            </div>
          }
          @case ('nodata') {
            <div class="blank" role="status">
              <h2>No tickets yet</h2>
              <p>{{ ticketSystem.directUpload() ? 'Upload a ServiceNow incident or walk-up export (.xlsx)' : 'Upload an export from your ticket system' }} to see last week here.</p>
              <a class="btn btn-primary press" routerLink="/tickets/settings" [queryParams]="upload">
                <ng-icon name="lucideUpload" size="16" aria-hidden="true" />Upload export
              </a>
            </div>
          }
          @default {<app-glance-tiles />}
        }
        @if (body()) {
          <app-glance-lists />
          <app-glance-days />
        }
      }
      @if (store.showTasks() || store.showHuddles()) {<app-glance-team />}
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; container: glance / inline-size; }
    p, h1 { margin: 0; }
    .glance { display: flex; flex-direction: column; gap: var(--s5); }
    .head {
      display: grid; grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: 'title data acts' 'sub data acts';
      align-items: end;
    }
    .title { grid-area: title; color: var(--ink); font-size: 28px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.15; }
    .name.keep { display: inline-block; }
    .sub { grid-area: sub; margin-top: var(--s1); color: var(--ink-3); font-size: 15px; line-height: 1.5; }
    .data { grid-area: data; margin-left: var(--s5); }
    .acts { grid-area: acts; display: flex; align-items: center; gap: var(--s2); margin-left: var(--s3); }
    .btn { white-space: nowrap; }
    .short { display: none; }
    .notice {
      display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s4); color: var(--warn);
      border: 1px solid rgba(240, 196, 60, 0.35); border-radius: var(--r3); background: var(--amber-tint); font-size: 15px;
    }
    .notice p { flex: 1; min-width: 0; color: var(--ink); line-height: 1.45; }
    .notice ng-icon { flex: none; }
    .alert {
      display: flex; align-items: center; gap: var(--s3); padding: var(--s4);
      border: 1px solid var(--danger); border-radius: var(--r3); background: var(--danger-tint); color: var(--danger);
    }
    .alert div { flex: 1; min-width: 0; }
    .alert h2, .blank h2 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.4; }
    .alert p { margin-top: 2px; color: var(--ink-2); font-size: 13px; }
    .blank {
      display: flex; flex-direction: column; align-items: flex-start; gap: var(--s2); padding: var(--s5) var(--ta-pad);
      border: 1px solid var(--line); border-radius: var(--r3); background: var(--panel); box-shadow: var(--neu-raised);
    }
    .blank p { max-width: 52ch; color: var(--ink-3); font-size: 15px; line-height: 1.5; }
    .blank .btn { margin-top: var(--s2); }
    @media (prefers-reduced-motion: no-preference) {
      .head, .notice { animation: g-fade var(--dur-2) var(--ease-out) backwards; }
    }
    @keyframes g-fade { from { opacity: 0; } }
    @media (pointer: coarse) { :host { --g-data-pull: -8px; } }
    @container glance (max-width: 1000px) {
      .head { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'title data' 'sub sub' 'acts acts'; }
      .data { align-self: start; margin-left: var(--s3); }
      .acts { margin: var(--s3) 0 0; }
    }
    /* phones: the data line stays beside the greeting while both fit and drops under it when they do not
       (two upload dates), so the greeting is never squeezed into a narrow column */
    @container glance (max-width: 480px) {
      .glance { gap: var(--s4); }
      .head { display: flex; flex-wrap: wrap; align-items: flex-start; column-gap: var(--s3); }
      .title { order: 0; flex: 1 1 0; min-width: min(100%, 200px); font-size: 24px; text-wrap: balance; }
      /* centred on the greeting's first line; the 44px touch box overlaps the line instead of pushing it */
      .data { order: 1; margin: var(--g-data-pull, -2px) 0; }
      .sub { order: 2; flex-basis: 100%; text-wrap: balance; }
      .acts { order: 3; flex-basis: 100%; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .acts .btn { min-width: 0; }
      .a-present { order: -1; }
      .a-report { order: 1; }
      .long { display: none; }
      .short { display: inline; }
      .notice { flex-wrap: wrap; padding: var(--s3); }
      .notice p { flex-basis: calc(100% - 32px); }
      .notice .btn { width: 100%; }
      .alert { flex-direction: column; align-items: flex-start; }
      .blank { padding: var(--s4); }
    }
  `,
})
export class GlanceHomeComponent {
  protected readonly ticketSystem = inject(TicketSystemService);
  protected readonly store = inject(HomePulseStore);
  private readonly auth = inject(AuthService);

  protected readonly entrance = inject(GlanceData).entrance;
  protected readonly greet = greeting(new Date().getHours());
  protected readonly upload = { section: 'sources' };
  protected readonly loadError = WEEK_LOAD_ERROR;
  /** Names up to this long stay on one line ('Good morning,' then 'Maria Santos' on a phone); longer ones wrap. */
  protected readonly keepName = 24;

  /** The whole name: in many names the first word is the surname. */
  protected readonly name = computed(() => this.auth.user()?.full_name?.trim() ?? '');
  protected readonly links = computed(() => {
    const w = this.store.week();
    return w ? homeLinks(w, '') : null;
  });
  protected readonly weekLabel = computed(() => {
    const w = this.store.week();
    return w ? weekName(w.from) : 'last week';
  });
  protected readonly sub = computed(() => {
    const w = this.store.week();
    const ins = this.store.insight();
    return w ? weekLine(w, ins?.totals.prev_from ?? ins?.period.prev_from) : 'Checking the latest data';
  });
  /** The lists and the day strip only make sense with a week of tickets, or while it loads. */
  protected readonly body = computed(() => ['loading', 'ready', 'empty'].includes(this.store.state()));
}
