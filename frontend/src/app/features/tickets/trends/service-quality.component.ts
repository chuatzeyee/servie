import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { SeriesPoint, ServicePoint, ServiceQuality } from '../models';
import { fmt1, fmtInt } from '../ui/chart-math';
import { LineChartComponent, LineSeries } from '../ui/line-chart.component';
import { isIncomplete, splitIncomplete } from './trends-model';
import { BRAND } from '../../../core/edition';

interface Pane {
  key: 'walkups_helped_pct' | 'resolved_3d_pct' | 'csat_pct';
  title: string;
  pct: number | null;
  prev: number | null;
  basis: string; // what the rate is of
  note: string;
  empty: string;
}

/** Percentage points between two rates: '+6.1 pts', or '' when either is missing. */
export function pointsText(now: number | null, before: number | null): string {
  if (now === null || before === null) return '';
  const d = Math.round((now - before) * 10) / 10;
  return d === 0 ? 'level' : `${d > 0 ? '+' : ''}${fmt1(d)} pts`;
}

/** Service quality for management: walk-ups helped, incidents resolved within 3 days, CSAT. */
@Component({
  selector: 'app-trends-service',
  standalone: true,
  imports: [LineChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panes">
      @for (p of panes(); track p.key) {
        <section class="pane" [attr.aria-label]="p.title">
          <h3>{{ p.title }}</h3>
          @if (p.pct !== null) {
            <p class="big"><span class="num">{{ pct(p.pct) }}</span>
              @if (change(p); as d) {<span class="pts" [class.up]="d.startsWith('+')" [class.down]="d.startsWith('-')">{{ d }}</span>}
            </p>
            <p class="basis">{{ p.basis }}@if (p.prev !== null) {<span>; was {{ pct(p.prev) }} in {{ against() }}</span>}</p>
            <tk-line-chart [labels]="labels()" [series]="lines()[p.key]" [height]="150" format="pct" [label]="p.title + ' per ' + unit()" />
          } @else {
            <p class="empty">{{ p.empty }}</p>
          }
          @if (p.note) {<p class="note">{{ p.note }}</p>}
        </section>
      }
    </div>
    @if (questions().length > 1) {
      <div class="questions">
        <h3>CSAT by question</h3>
        <ul>
          @for (q of questions(); track q.label) {
            <li><span class="q" [title]="q.label">{{ q.label }}</span><span class="v">{{ q.pct === null ? 'few answers' : pct(q.pct) }}</span><span class="n">{{ fmt(q.responses) }}</span></li>
          }
        </ul>
      </div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; container: svc / inline-size; }
    .panes { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s5); }
    .pane { display: flex; flex-direction: column; gap: var(--s2); min-width: 0; }
    h3 { color: var(--ink-2); font-size: var(--t-small); font-weight: 600; }
    .big { display: flex; align-items: baseline; gap: var(--s2); margin: 0; }
    .num { color: var(--ink); font-family: var(--font-figure); font-size: 28px; font-weight: var(--w-figure); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .pts { color: var(--ink-3); font-family: var(--font-mono); font-size: var(--t-small); font-weight: 600; }
    .pts.up { color: var(--ok); }
    .pts.down { color: var(--danger); }
    .basis, .note, .empty { margin: 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .note { color: var(--warn); }
    .empty { padding: var(--s3) 0; }
    .questions { margin-top: var(--s4); padding-top: var(--s4); border-top: 1px solid var(--line-soft); }
    .questions ul { display: grid; gap: var(--s2); margin: var(--s2) 0 0; padding: 0; list-style: none; }
    .questions li { display: grid; grid-template-columns: minmax(0, 1fr) 7ch 6ch; gap: var(--s2); font-size: var(--t-small); }
    .q { overflow: hidden; color: var(--ink-2); white-space: nowrap; text-overflow: ellipsis; }
    .v, .n { font-family: var(--font-mono); text-align: right; font-variant-numeric: tabular-nums; }
    .v { color: var(--ink); font-weight: 600; }
    .n { color: var(--ink-3); }
    @container svc (min-width: 820px) {
      .panes { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .pane + .pane { padding-left: var(--s5); border-left: 1px solid var(--line); }
    }
  `,
})
export class ServiceQualityComponent {
  private readonly ticketSystem = inject(TicketSystemService);
  readonly service = input.required<ServiceQuality>();
  /** The volume chart's buckets and the service values for them, already trimmed alike. */
  readonly series = input.required<SeriesPoint[]>();
  readonly points = input.required<ServicePoint[]>();
  readonly unit = input('month');
  readonly against = input('in the comparison');

  protected readonly fmt = fmtInt;
  protected readonly labels = computed(() => this.series().map((p) => p.label));

  protected readonly panes = computed<Pane[]>(() => {
    const s = this.service();
    const untimed = s.resolved_3d.untimed;
    const sends = this.ticketSystem.hasButton();
    return [
      {
        key: 'walkups_helped_pct', title: 'Walk-ups helped', pct: s.walkups_helped.pct, prev: s.walkups_helped.prev_pct,
        basis: `of ${fmtInt(s.walkups_helped.count)} walk-ups that ended, not abandoned`, note: '',
        empty: 'Too few walk-ups ended in this period to give a rate.',
      },
      {
        key: 'resolved_3d_pct', title: 'Incidents resolved within 3 days', pct: s.resolved_3d.pct, prev: s.resolved_3d.prev_pct,
        basis: `of ${fmtInt(s.resolved_3d.count)} incidents with a resolve time`,
        note: untimed ? `${fmtInt(untimed)} finished incidents have no resolve time yet.${sends ? ` Each Send to ${BRAND} click fills in more.` : ''}` : '',
        empty: `No resolve times for this period yet.${sends ? ` Each Send to ${BRAND} click fills in older months.` : ''}`,
      },
      {
        key: 'csat_pct', title: 'Customer satisfaction (CSAT)', pct: s.csat.pct, prev: s.csat.prev_pct,
        basis: `average score of ${fmtInt(s.csat.responses)} survey answers, on a 0 to 100 scale`, note: '',
        empty: `No survey answers for this period yet.${sends ? ` They arrive with Send to ${BRAND} when your ServiceNow account can read survey results.` : ''}`,
      },
    ];
  });

  protected readonly questions = computed(() => this.service().csat.questions);

  protected readonly lines = computed(() => {
    const incomplete = this.series().map(isIncomplete);
    const of = (key: Pane['key']): LineSeries[] => {
      const split = splitIncomplete(this.points().map((p) => p[key]), incomplete);
      return [
        { name: 'Rate', values: split.complete, style: 'solid', color: 'var(--duty)' },
        ...(split.incomplete.some((v) => v !== null)
          ? [{ name: `Incomplete ${this.unit()}`, values: split.incomplete, style: 'partial' as const, color: 'var(--duty)' }]
          : []),
      ];
    };
    return { walkups_helped_pct: of('walkups_helped_pct'), resolved_3d_pct: of('resolved_3d_pct'), csat_pct: of('csat_pct') };
  });

  protected change(p: Pane): string {
    return pointsText(p.pct, p.prev);
  }

  protected pct(v: number): string {
    return `${fmt1(v)}%`;
  }
}
