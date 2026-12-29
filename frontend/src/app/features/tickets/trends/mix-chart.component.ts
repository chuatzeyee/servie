import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRotateCw } from '@ng-icons/lucide';
import { SERIES_COLOR, fmt1, hostWidth } from '../ui/chart-math';
import { LineChartComponent, LineSeries } from '../ui/line-chart.component';
import { ChannelSplit, ChannelStatus } from './trends-model';

/** Below this width the panes stack (see the mix container query); a share range under FLAT_POINTS is flat. */
const TWO_PANE_MIN = 720;
const FLAT_POINTS = 4;

/** Mix over time: issue share of tickets, and walk-ups against incidents when the scope is All. */
@Component({
  selector: 'app-trends-mix',
  standalone: true,
  imports: [NgIcon, LineChartComponent],
  providers: [provideIcons({ lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panes" [class.two]="channelStatus() !== 'hidden'">
      <section class="pane" aria-labelledby="mix-share">
        <header>
          <div>
            <h3 id="mix-share">Issue share</h3>
            <p class="sub">Issues as % of tickets, per {{ unit() }}</p>
          </div>
          @if (overallShare() !== null) {<p class="stat"><b>{{ pct(overallShare()) }}</b> overall</p>}
        </header>
        @if (flat(); as f) {
          <div class="flat">
            <p class="range"><span class="dot" aria-hidden="true"></span>Steady between <b>{{ pct(f.min) }}</b> and <b>{{ pct(f.max) }}</b> per {{ unit() }}</p>
            <div class="bar" aria-hidden="true"><span class="fill" [style.width.%]="overallShare() ?? f.max"></span></div>
            <p class="split"><span>Issues</span><span>Enquiries {{ pct(enquiryShare()) }}</span></p>
          </div>
        } @else {
          <p class="key" aria-hidden="true"><i></i>Issues, % of tickets</p>
          <tk-line-chart [labels]="labels()" [series]="shareLines()" [height]="200" [label]="'Issue share per ' + unit() + ', percent'" />
        }
      </section>

      @if (channelStatus() !== 'hidden') {
        <section class="pane" aria-labelledby="mix-channel" [attr.aria-busy]="channelStatus() === 'loading'">
          <header>
            <div>
              <h3 id="mix-channel">Channel</h3>
              <p class="sub">Walk-ups and incidents, tickets per {{ unit() }}</p>
            </div>
          </header>
          @switch (channelStatus()) {
            @case ('ready') {
              <tk-line-chart [labels]="labels()" [series]="channelLines()" [height]="200" [label]="'Walk-ups and incidents per ' + unit()" />
              @if (channelNote()) {<p class="note">{{ channelNote() }}</p>}
            }
            @case ('error') {
              <div class="state" role="alert">
                <p>{{ channelError() }}</p>
                <button type="button" class="btn btn-sm" (click)="retry.emit()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
              </div>
            }
            @default {
              <p class="visually-hidden" role="status">Loading the channel split...</p>
              <span class="sk" aria-hidden="true"></span>
            }
          }
        </section>
      }
    </div>
    @if (note()) {<p class="note foot">{{ note() }}</p>}
  `,
  styles: `
    :host { display: block; min-width: 0; container: mix / inline-size; }
    .panes { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s5); }
    .pane { display: flex; flex-direction: column; gap: var(--s3); min-width: 0; }
    header { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); }
    h3 { color: var(--ink-2); font-size: var(--t-small); font-weight: 600; }
    .sub { margin: 2px 0 0; color: var(--ink-3); font-size: var(--t-small); }
    .stat { margin: 0; color: var(--ink-3); font-size: var(--t-small); white-space: nowrap; }
    .stat b { color: var(--ink); font-family: var(--font-figure); font-size: var(--t-h1); font-weight: var(--w-figure); letter-spacing: -0.02em; }
    .note { margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .foot { margin-top: var(--s3); }
    .key { display: flex; align-items: center; gap: 6px; margin: 0 0 calc(var(--s2) - var(--s3)); color: var(--ink-2); font-size: 12px; }
    .key i { width: 16px; height: 2px; background: var(--c-issue); }
    .state {
      display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: var(--s2);
      min-height: 200px; color: var(--ink-2); font-size: var(--t-small);
    }
    .state p { margin: 0; }
    .sk {
      display: block; height: 200px; border-radius: var(--r2);
      background: linear-gradient(100deg, var(--panel) 30%, var(--raise) 50%, var(--panel) 70%) 0 0 / 300% 100%;
    }
    @media (prefers-reduced-motion: no-preference) {
      .sk { animation: sweep 1.6s var(--ease-in-out, ease-in-out) infinite; }
    }
    @keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
    /* a near-constant share reads better as a stat than as a flat line across an empty plot */
    .flat { display: flex; flex-direction: column; gap: var(--s2); }
    .range { margin: 0; color: var(--ink-2); font-size: var(--t-small); line-height: 1.5; }
    .range b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .dot { display: inline-block; width: 8px; height: 8px; margin-right: 8px; border-radius: 50%; background: var(--c-issue); }
    .bar { height: 10px; border-radius: 5px; background: var(--c-enquiry); overflow: hidden; }
    .fill { display: block; height: 100%; background: var(--c-issue); }
    .split { display: flex; justify-content: space-between; gap: var(--s3); margin: 0; color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: grow var(--dur-4, 700ms) var(--ease-out, ease-out) both; transform-origin: left center; }
    }
    @keyframes grow { from { transform: scaleX(0); } }
    @container mix (min-width: 720px) {
      .panes.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .panes.two .pane + .pane { padding-left: var(--s5); border-left: 1px solid var(--line); }
    }
  `,
})
export class MixChartComponent {
  readonly labels = input.required<string[]>();
  readonly share = input.required<(number | null)[]>();
  readonly overallShare = input<number | null>(null);
  readonly unit = input('month');
  readonly channel = input<ChannelSplit | null>(null);
  readonly channelStatus = input<ChannelStatus>('hidden');
  readonly channelError = input('');
  readonly channelNote = input('');
  /** Why some buckets are blank on both charts. */
  readonly note = input('');
  readonly retry = output<void>();

  private readonly width = hostWidth(1000);
  /**
   * The share's range when it barely moves (under FLAT_POINTS) and the line would sit alone or stacked:
   * shown as a stat strip instead of a chart. Null keeps the chart.
   */
  protected readonly flat = computed<{ min: number; max: number } | null>(() => {
    const values = this.share().filter((v): v is number => v !== null);
    if (values.length < 2) return null;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const alone = this.channelStatus() === 'hidden' || this.width() < TWO_PANE_MIN;
    return alone && max - min < FLAT_POINTS ? { min, max } : null;
  });
  protected readonly enquiryShare = computed(() => {
    const s = this.overallShare();
    return s === null ? null : Math.round((100 - s) * 10) / 10;
  });

  protected readonly shareLines = computed<LineSeries[]>(() => [
    { name: 'Issue share %', values: this.share(), style: 'solid', color: SERIES_COLOR.issue },
  ]);

  protected readonly channelLines = computed<LineSeries[]>(() => {
    const c = this.channel();
    if (!c) return [];
    return [
      { name: 'Incidents', values: c.incidents, style: 'solid', color: SERIES_COLOR.incident },
      { name: 'Walk-ups', values: c.walkups, style: 'solid', color: SERIES_COLOR.walkup },
    ];
  });

  protected pct(v: number | null): string {
    return v === null ? '-' : `${fmt1(v)}%`;
  }
}
