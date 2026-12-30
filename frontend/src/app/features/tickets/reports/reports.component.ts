import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert, lucideUpload } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { ReportQuery, TicketsApi } from '../data/tickets-api';
import { Report } from '../models';
import { createLoader } from '../state/loader';
import { formatDay, latestCompleteWeek, rangeLabel } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt } from '../ui/chart-math';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { LoadErrorComponent } from '../explore/load-error.component';
import { EmailDraftComponent } from './email-draft.component';
import { PngPreviewComponent } from './png-preview.component';
import {
  TEAMS_KEY,
  coverageNotes,
  digestTiles,
  freshestData,
  parseTeams,
  pngFilename,
  teamChips,
  toggleTeam,
  uncoveredDatasets,
} from './report-model';
import { ReportDigestComponent } from './report-digest.component';
import { ReportSetupComponent } from './report-setup.component';

type ReportsState = 'error' | 'loading' | 'empty' | 'ready';

const sameQuery = (a: ReportQuery | null, b: ReportQuery): boolean => JSON.stringify(a) === JSON.stringify(b);

function storedTeams(): string[] {
  try {
    return parseTeams(localStorage.getItem(TEAMS_KEY));
  } catch {
    return []; // storage blocked: fall back to all teams
  }
}

/** Reports: the weekly report for the chosen period: PNG summary, headline numbers and an editable email. */
@Component({
  selector: 'app-tickets-reports',
  standalone: true,
  imports: [
    RouterLink, NgIcon, ReportDigestComponent, EmptyStateComponent, ReportSetupComponent, EmailDraftComponent,
    PngPreviewComponent, LoadErrorComponent,
  ],
  providers: [provideIcons({ lucideTriangleAlert, lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="reports" [attr.aria-busy]="active().loading()">
      <app-report-setup class="side" [period]="store.rangeLabel()" [compared]="compared()" [chips]="chips()"
        [total]="base.data()?.total ?? null" [error]="teamsError()" (toggle)="toggle($event)" (all)="setTeams([])"
        (retry)="base.retry()" />

      <section class="main" aria-label="Report preview">
        @if (coverage().length) {
          <div class="coverage" role="status">
            <ng-icon name="lucideTriangleAlert" size="18" aria-hidden="true" />
            <ul>
              @for (note of coverage(); track note) {<li>{{ note }}</li>}
            </ul>
            <a class="btn" routerLink="/tickets/settings" [queryParams]="sourcesParams()">
              <ng-icon name="lucideUpload" size="15" aria-hidden="true" />Import tickets
            </a>
          </div>
        }

        @switch (state()) {
          @case ('error') {
            <app-load-error title="The report could not be loaded" [message]="active().error() ?? ''" (retry)="retry()" />
          }
          @case ('loading') {
            <p class="visually-hidden" role="status">Loading the report</p>
            <div class="sk-wrap" aria-hidden="true">
              <div class="sk-card digest">@for (n of [1, 2, 3]; track n) {<div><span class="sk skeleton t"></span><span class="sk skeleton big"></span></div>}</div>
              <div class="work">
                <div class="sk-card email"><span class="sk skeleton t"></span><span class="sk skeleton line"></span><span class="sk skeleton field"></span><span class="sk skeleton area"></span></div>
                <div class="sk-card phone"><span class="sk skeleton t"></span><span class="sk skeleton image"></span></div>
              </div>
            </div>
          }
          @case ('empty') {
            <tk-empty-state [title]="empty().title" [text]="empty().text">
              @if (empty().teams) {
                <button type="button" class="btn btn-primary" (click)="setTeams([])">Include all teams</button>
              } @else {
                @if (canJump()) {
                  <button type="button" class="btn btn-primary" (click)="store.setRange(latestWeek())">Jump to the latest week with data</button>
                }
                <a class="btn" routerLink="/tickets/settings" [queryParams]="sourcesParams()">Data sources</a>
              }
            </tk-empty-state>
          }
          @case ('ready') {
            @if (report(); as r) {
              <div class="ready" [class.busy]="refreshing()">
                <app-report-digest class="reveal" style="--i: 0" [tiles]="tiles()" />
                <div class="work">
                  <app-report-email class="reveal" style="--i: 1" [subject]="r.email.subject" [body]="r.email.body" [attachment]="filename()" />
                  <app-report-png class="reveal" style="--i: 2" [png]="png.data()" [loading]="pngBusy()" [error]="png.error()" [filename]="filename()"
                    [alt]="alt()" (retry)="png.retry()" />
                </div>
              </div>
            }
          }
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: block; container: reports / inline-size; }
    .reports { display: grid; grid-template-columns: 232px minmax(0, 1fr); gap: var(--ta-gap); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--ta-gap); min-width: 0; }
    .ready { display: flex; flex-direction: column; gap: var(--ta-gap); transition: opacity 150ms var(--ease-out, ease-out); }
    .ready.busy { opacity: 0.6; transition-delay: 180ms; }
    .work { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--ta-gap); align-items: start; }
    .coverage {
      display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s4);
      border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); border-radius: var(--r3);
      background: var(--amber-tint); color: var(--warn); box-shadow: var(--neu-raised);
    }
    .coverage ul { flex: 1; display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; color: var(--ink); font-size: var(--t-body); }
    .btn { gap: var(--s1); white-space: nowrap; }
    .sk-card {
      border-radius: var(--r3); background: var(--card); border: 1px solid var(--line); box-shadow: var(--neu-raised);
      padding: var(--ta-pad); display: grid; gap: var(--s3); align-content: start;
    }
    .sk-wrap { display: flex; flex-direction: column; gap: var(--ta-gap); }
    .sk-card.digest { grid-template-columns: repeat(3, minmax(0, 1fr)); padding: var(--s4) var(--ta-pad); }
    .sk-card.digest > div { display: grid; gap: 10px; }
    .sk-card.email { height: 560px; }
    .sk-card.phone { height: 640px; }
    .sk { height: 12px; border-radius: 4px; } /* shimmer comes from the global .skeleton */
    .sk.t { width: 40%; height: 10px; }
    .sk.big { width: 55%; height: 30px; }
    .sk.line { width: 70%; }
    .sk.field { height: 40px; border-radius: var(--r1); }
    .sk.area { height: 320px; border-radius: var(--r1); }
    .sk.image { height: 520px; border-radius: var(--r2); }
    @media (prefers-reduced-motion: no-preference) {
      .reveal { animation: rp-rise var(--dur-3, 420ms) var(--ease-out, ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
    }
    @keyframes rp-rise { from { opacity: 0; transform: translateY(8px); } }
    @container reports (min-width: 1300px) {
      .reports { grid-template-columns: 280px minmax(0, 1fr); }
      .work { grid-template-columns: minmax(0, 1fr) 400px; }
    }
    @container reports (max-width: 980px) {
      .reports { grid-template-columns: minmax(0, 1fr); }
    }
    @container reports (max-width: 720px) {
      .work { grid-template-columns: minmax(0, 1fr); }
      .coverage { flex-wrap: wrap; }
      .sk-card.digest { grid-template-columns: 1fr; }
      .sk-card.phone { display: none; }
    }
  `,
})
export class ReportsComponent {
  private readonly org = inject(OrgProfileService);
  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);

  /** Selected teams; [] = all teams. Persisted per browser. */
  private readonly teams = signal<string[]>(storedTeams());
  private readonly query = computed<ReportQuery>(() => {
    const { from, to } = this.store.range();
    return { date_from: from, date_to: to, teams: this.teams() };
  });
  /** The default period depends on where the data ends, so wait for the data sources (or their failure). */
  private readonly settled = computed(() => this.store.sources() !== null || this.store.sourcesError() !== null);

  private readonly baseQuery = computed<ReportQuery | null>(() => (this.settled() ? { ...this.query(), teams: [] } : null));
  /** The unfiltered report: the team list (with counts) and, when no team is picked, the report itself. */
  protected readonly base = createLoader(
    this.baseQuery,
    (q) => this.api.report(q),
    'Could not load the report.',
  );
  private readonly filtered = createLoader(
    computed<ReportQuery | null>(() => (this.settled() && this.teams().length ? this.query() : null)),
    (q) => this.api.report(q),
    'Could not load the report for the selected teams.',
  );
  protected readonly active = computed(() => (this.teams().length ? this.filtered : this.base));
  /**
   * The report on screen. The first team pick has no filtered answer yet: keep the all-teams report (dimmed)
   * instead of dropping to skeletons, so the page does not jump twice.
   */
  protected readonly report = computed<Report | null>(() => {
    const a = this.active();
    return a.data() ?? (a !== this.base && a.loading() ? this.base.data() : null);
  });
  /** The report on screen answers the current period and teams (not a previous query kept while loading). */
  private readonly current = computed(() => sameQuery(this.active().loadedQuery(), this.query()));
  /** A newer request is in flight over a report already shown: dim it rather than flash skeletons. */
  protected readonly refreshing = computed(() => this.active().loading() && this.report() !== null);

  /** The PNG follows the report: only for the current query, and only when it has tickets (the endpoint 404s otherwise). */
  protected readonly png = createLoader(
    computed<ReportQuery | null>(() => {
      const r = this.report();
      return r && this.current() && r.total > 0 ? this.query() : null;
    }),
    (q) => this.api.reportPng(q),
    'Could not draw the summary image.',
  );
  /** Busy until the PNG answers the current query, so Download/Copy never hand out the previous period's image. */
  protected readonly pngBusy = computed(
    () => this.png.loading() || this.refreshing() || !sameQuery(this.png.loadedQuery(), this.query()),
  );

  protected readonly state = computed<ReportsState>(() => {
    const r = this.report();
    if (!r) return this.active().error() ? 'error' : 'loading';
    if (r.total > 0) return 'ready';
    // An empty answer only describes the query it answered: while the next one loads, say so.
    return this.current() ? 'empty' : 'loading';
  });

  protected readonly teamsError = computed(() => (this.base.error() ? 'Could not load the team list.' : null));
  protected readonly chips = computed(() => {
    const all = this.base.data();
    if (all) return teamChips(all.teams, this.teams());
    // Failed: keep the selected teams (so they can be cleared) without inventing counts.
    return this.base.error() ? teamChips(null, this.teams()) : null;
  });
  /** Tickets across all teams for the current period; null while unknown (loading, stale or failed). */
  private readonly allTeamsTotal = computed(() => {
    const data = this.base.data();
    const q = this.baseQuery();
    return data && q && sameQuery(this.base.loadedQuery(), q) ? data.total : null;
  });
  protected readonly compared = computed(() => {
    const p = (this.report() ?? this.base.data())?.period;
    return p?.prev_from && p.prev_to ? rangeLabel({ from: p.prev_from, to: p.prev_to }) : '';
  });
  protected readonly tiles = computed(() => {
    const r = this.report();
    return r ? digestTiles(r, uncoveredDatasets(this.store.sources(), this.store.range())) : [];
  });
  protected readonly filename = computed(() => {
    const r = this.report();
    return r ? pngFilename(r, this.org.words().picture_name) : '';
  });
  protected readonly alt = computed(() => {
    const r = this.report();
    return r ? `Mobile summary for ${r.period.label}: ${fmtInt(r.total)} tickets` : '';
  });

  protected readonly coverage = computed(() =>
    coverageNotes(this.store.sources(), this.store.range(), this.store.today()),
  );
  private readonly freshest = computed(() => freshestData(this.store.sources()));
  protected readonly latestWeek = computed(() =>
    latestCompleteWeek(this.store.today(), freshestData(this.store.sources(), true)),
  );
  protected readonly canJump = computed(() => {
    const week = this.latestWeek();
    const range = this.store.range();
    return this.freshest() !== null && (week.from !== range.from || week.to !== range.to);
  });
  protected readonly sourcesParams = computed(() => ({ ...this.store.sharedParams(), section: 'sources' }));

  protected readonly empty = computed(() => {
    const allTeams = this.allTeamsTotal();
    const label = this.store.rangeLabel();
    if (this.teams().length && allTeams !== 0) {
      const others = allTeams === null ? '' : `; all teams had ${fmtInt(allTeams)}`;
      return {
        teams: true,
        title: 'No tickets for the selected teams',
        text: `${this.teams().join(', ')} had no tickets in ${label}${others}.`,
      };
    }
    const { from, to } = this.store.range();
    const last = this.freshest();
    return {
      teams: false,
      title: from || to ? `No tickets in ${label}` : 'No tickets yet',
      text: last ? `Latest data ends ${formatDay(last)}.` : 'Import a file from your ticket system to see your report.',
    };
  });

  protected toggle(team: string): void {
    this.setTeams(toggleTeam(this.teams(), team));
  }

  protected setTeams(next: string[]): void {
    this.teams.set(next);
    try {
      localStorage.setItem(TEAMS_KEY, JSON.stringify(next));
    } catch {
      // storage blocked or full: the selection still applies for this visit
    }
  }

  protected retry(): void {
    [this.base, this.filtered].filter((l) => l.error() !== null).forEach((l) => l.retry());
  }
}
