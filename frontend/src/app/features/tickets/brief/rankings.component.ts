import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Insight, RankRow, Scope, TicketFilters } from '../models';
import { BarListComponent } from '../ui/bar-list.component';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';
import { CardComponent } from '../ui/card.component';
import { compared, optionalRankings, rankTotal, rebaseShares } from './brief-model';

type TopicMode = 'topics' | 'families';

interface Ranking {
  key: string;
  title: string;
  sub: string;
  rows: RankRow[];
  filter: keyof TicketFilters;
  empty: string;
}

const LIMIT = 8;
const HIDDEN_NOTE = 'Alerts and unclassified tickets are hidden';

/** Ranked cards: topics (or families), applications, teams when more than one, departments for incidents. */
@Component({
  selector: 'app-brief-rankings',
  standalone: true,
  imports: [BarListComponent, CardComponent, SegmentedComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The cards join the parent grid directly.
  host: { style: 'display: contents' },
  template: `
    @for (r of rankings(); track r.key; let first = $first; let i = $index) {
      <tk-card class="enter" [style.--i]="i + 4" [title]="r.title" [sub]="r.sub">
        @if (first) {
          <tk-segmented card-actions label="Rank by" [options]="modes" [value]="mode()" (change)="setMode($event)" />
        }
        @if (r.rows.length) {
          <tk-bar-list [rows]="r.rows" [limit]="limit" [total]="total(r.rows)" [label]="r.title"
            [showDelta]="showDelta()" [goodWhen]="r.key === 'teams' || r.key === 'departments' ? 'neutral' : 'down'" (pick)="pick(r, $event)" />
        } @else {
          <p class="none">{{ r.empty }}</p>
        }
      </tk-card>
    }
  `,
  styles: `
    .none { margin: 0; color: var(--ink-3); font-size: var(--t-body); }
  `,
})
export class RankingsComponent {
  readonly insight = input.required<Insight>();
  readonly scope = input.required<Scope>();
  readonly noiseHidden = input(true);
  readonly explore = output<TicketFilters>();

  protected readonly limit = LIMIT;
  protected readonly modes: SegmentOption[] = [
    { value: 'topics', label: 'Topics' },
    { value: 'families', label: 'Families' },
  ];
  protected readonly mode = signal<TopicMode>('topics');
  protected readonly total = rankTotal;
  /** No comparison period: drop the change column rather than print "n/a" on every row. */
  protected readonly showDelta = computed(() => compared(this.insight()));

  protected readonly rankings = computed<Ranking[]>(() => {
    const ins = this.insight();
    const families = this.mode() === 'families';
    const noiseSub = this.noiseHidden() ? HIDDEN_NOTE : '';
    const list: Ranking[] = [
      {
        key: 'topics', title: families ? 'Top families' : 'Top topics', sub: noiseSub,
        rows: families ? ins.families : ins.topics, filter: families ? 'family' : 'topic',
        empty: this.noiseHidden() ? 'Only alerts and unclassified tickets this period.' : 'No topics this period.',
      },
      {
        key: 'applications', title: 'Applications', sub: 'Tickets that name an application',
        rows: ins.applications, filter: 'application', empty: 'No ticket names an application this period.',
      },
    ];
    const optional = optionalRankings(ins, this.scope());
    if (optional.teams) {
      // Walk-ups carry no assignment group, so shares are of assigned tickets, not of every ticket.
      list.push({
        key: 'teams', title: 'Teams', sub: 'Share of tickets with an assignment group', rows: rebaseShares(ins.teams),
        filter: 'team', empty: '',
      });
    }
    if (optional.departments) {
      list.push({
        key: 'departments', title: 'Departments', sub: 'Caller department', rows: ins.departments,
        filter: 'department', empty: '',
      });
    }
    return list;
  });

  protected pick(r: Ranking, label: string): void {
    this.explore.emit({ [r.filter]: label });
  }

  protected setMode(value: string): void {
    this.mode.set(value === 'families' ? 'families' : 'topics');
  }
}
