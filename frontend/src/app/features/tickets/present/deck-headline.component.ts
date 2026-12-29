import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Insight, Scope } from '../models';
import { SERIES_COLOR, fmt1, fmtInt } from '../ui/chart-math';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';
import { DeltaChipComponent } from '../ui/delta-chip.component';
import { DeckFigureComponent } from './deck-figure.component';
import { Gauge, comparisonPhrase, datasetSplit, normalGauge, partialPeriodText } from './deck-model';

interface Part {
  label: string;
  value: number;
  share: number;
  color: string;
}

function parts(a: [string, number, string], b: [string, number, string]): Part[] | null {
  const sum = a[1] + b[1];
  if (sum <= 0) return null;
  return [a, b].map(([label, value, color]) => ({ label, value, color, share: (value / sum) * 100 }));
}

/** Headline slide body: the giant total with its change, the two splits and the normal-range gauge. */
@Component({
  selector: 'app-deck-headline',
  standalone: true,
  imports: [NgIcon, DeltaChipComponent, DeckFigureComponent],
  providers: [provideIcons({ lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (insight().totals.total === 0) {
      <div class="empty" role="status">
        <p class="why">{{ emptyReason() }}</p>
        @if (canJump()) {
          <button type="button" class="btn btn-primary btn-lg" (click)="jumpLatest.emit()">Jump to the latest week with data</button>
        }
      </div>
    } @else {
      <div class="layout">
        <div class="hero">
          <app-deck-figure class="num" [value]="fmt(insight().totals.total)" />
          <span class="unit">{{ insight().totals.total === 1 ? 'ticket' : 'tickets' }}</span>
          @if (compareText(); as text) {
            <span class="cmp">
              <tk-delta [pct]="insight().totals.delta_pct.total" [abs]="delta()" size="lg" />
              <span>{{ text }}</span>
            </span>
          }
          @if (comparisonNote()) {
            <p class="caveat"><ng-icon name="lucideTriangleAlert" size="20" aria-hidden="true" />{{ comparisonNote() }}</p>
          }
          @if (partialText(); as caveat) {
            <p class="caveat"><ng-icon name="lucideTriangleAlert" size="20" aria-hidden="true" />{{ caveat }}</p>
          }
        </div>
        <div class="facts">
          @for (row of splits(); track row.title; let k = $index) {
            <section class="split" [attr.aria-label]="row.title" [style.--k]="k">
              <div class="labels">
                @for (p of row.parts; track p.label) {
                  <span class="part-label"><i [style.background]="p.color"></i>{{ p.label }}
                    <b>{{ fmt(p.value) }}</b><span class="share">{{ pct(p.share) }}</span></span>
                }
              </div>
              <div class="bar" aria-hidden="true">
                @for (p of row.parts; track p.label) {
                  @if (p.value > 0) {<span [style.flex-grow]="p.value" [style.background]="p.color"></span>}
                }
              </div>
            </section>
          }
          @if (singleNote(); as note) {<p class="note">{{ note }}</p>}
          @if (gauge(); as g) {
            <section [class]="'gauge ' + g.status" aria-label="Normal range">
              <div class="labels">
                <span class="status">{{ g.text }}</span>
                <span class="range">Usual week <b>{{ g.range }}</b></span>
              </div>
              <div class="track" aria-hidden="true">
                <span class="band" [style.left.%]="g.bandLeft" [style.width.%]="g.bandWidth"></span>
                <span class="median" [style.left.%]="g.median"></span>
                <span class="dot" [style.left.%]="g.value" [style.--from]="g.median + '%'"></span>
              </div>
              <p class="basis">{{ g.basis }}</p>
            </section>
          }
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .layout { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: clamp(32px, 5vw, 96px); align-items: center; }
    .hero { display: flex; flex-direction: column; gap: clamp(4px, 1vh, 12px); }
    .num {
      font-family: var(--font-figure); font-weight: var(--w-figure); line-height: 0.95; letter-spacing: -0.03em;
      font-size: clamp(120px, 22vh, 260px); color: var(--ink);
    }
    .unit { font-size: clamp(24px, 2.4vw, 40px); color: var(--ink-2); font-weight: 550; }
    .cmp { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; margin-top: clamp(8px, 2vh, 24px); font-size: clamp(18px, 1.5vw, 26px); color: var(--ink-2); }
    .cmp tk-delta { --t-h2: clamp(20px, 1.6vw, 28px); }
    .caveat {
      display: flex; align-items: center; gap: 10px; margin: clamp(4px, 1vh, 12px) 0 0; max-width: 40ch;
      color: var(--ink-2); font-size: clamp(16px, 1.2vw, 21px); line-height: 1.35; text-wrap: balance;
    }
    .caveat ng-icon { flex: none; color: var(--warn); }
    .facts { display: grid; gap: clamp(24px, 4.5vh, 48px); }
    .labels { display: flex; justify-content: space-between; gap: var(--s3); margin-bottom: 10px; }
    .part-label { display: inline-flex; align-items: baseline; gap: 8px; font-size: clamp(16px, 1.25vw, 22px); color: var(--ink-2); }
    .part-label:last-child { text-align: right; }
    .part-label i { align-self: center; width: 12px; height: 12px; border-radius: 3px; }
    .part-label b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .share { color: var(--ink-3); font-family: var(--font-mono); }
    .bar { display: flex; gap: 2px; height: clamp(14px, 2vh, 22px); border-radius: 4px; overflow: hidden; background: var(--line-soft); }
    .note { margin: 0; color: var(--ink-2); font-size: clamp(16px, 1.25vw, 22px); }
    .status { font-size: clamp(16px, 1.25vw, 22px); font-weight: 600; color: var(--ink); }
    .above .status { color: var(--warn); }
    .below .status { color: var(--ok); }
    .range { font-size: clamp(16px, 1.25vw, 22px); color: var(--ink-2); }
    .range b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .track { position: relative; height: 28px; }
    .track::before { content: ''; position: absolute; left: 0; right: 0; top: 13px; height: 2px; background: var(--line-strong); }
    .band { position: absolute; top: 6px; height: 16px; border-radius: 4px; background: var(--line-strong); }
    .median { position: absolute; top: 2px; width: 2px; height: 24px; margin-left: -1px; background: var(--ink-3); }
    .dot {
      position: absolute; top: 5px; width: 18px; height: 18px; margin-left: -9px; border-radius: 50%;
      background: var(--ink); box-shadow: 0 0 0 3px var(--void);
    }
    .above .dot { background: var(--warn); }
    .below .dot { background: var(--ok); }
    .basis { margin: 8px 0 0; color: var(--ink-3); font-size: clamp(14px, 1vw, 17px); }
    .empty { display: grid; justify-items: start; gap: var(--s4); max-width: 60ch; }
    .why { margin: 0; color: var(--ink-2); font-size: clamp(20px, 1.8vw, 30px); line-height: 1.35; }
    /* motion: bars sweep in one after the other, the usual range settles, then the dot travels from the median */
    @media (prefers-reduced-motion: no-preference) {
      .bar { animation: hl-reveal 500ms var(--ease-out, ease-out) both; animation-delay: calc(200ms + var(--k, 0) * 100ms); }
      .band, .median { animation: hl-fade 200ms ease-out 300ms both; }
      .dot { animation: hl-travel 600ms var(--ease-out, ease-out) 500ms both; }
    }
    @keyframes hl-reveal { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
    @keyframes hl-fade { from { opacity: 0; } }
    @keyframes hl-travel { from { left: var(--from); } }
    /* tablet portrait: the number above, the splits full width below */
    @media (max-width: 1000px) and (min-width: 641px) and (min-height: 501px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 48px; align-items: start; }
      .num { font-size: clamp(120px, 20vw, 180px); }
    }
    /* phone portrait: one column, the number sized to the screen, full-width splits under it */
    @media (max-width: 640px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 32px; align-items: start; }
      .num { font-size: clamp(64px, 22vw, 120px); }
      .unit { font-size: 22px; }
      .cmp { font-size: 17px; margin-top: 8px; }
      .cmp tk-delta { --t-h2: 20px; }
      .caveat { font-size: 15px; }
      .facts { gap: 28px; }
      .labels { flex-wrap: wrap; gap: 4px 16px; }
      .part-label, .status, .range, .note { font-size: 16px; white-space: nowrap; }
      .basis { font-size: 14px; }
    }
    /* phone landscape: keep two columns, sized to the short screen */
    @media (max-height: 500px) and (min-width: 641px) {
      .layout { gap: 40px; }
      .num { font-size: clamp(64px, 24vh, 112px); }
      .unit { font-size: 22px; }
      .cmp, .part-label, .status, .range, .note { font-size: 16px; }
      .part-label { white-space: nowrap; }
      .labels { flex-wrap: wrap; gap: 4px 16px; }
      .facts { gap: 20px; }
    }
  `,
})
export class DeckHeadlineComponent {
  readonly insight = input.required<Insight>();
  readonly scope = input.required<Scope>();
  /** Shown for an empty period when there is a later week with data to jump to. */
  readonly canJump = input(false);
  /** Why the delta is not like for like (a dataset absent from the comparison window), or ''. */
  readonly comparisonNote = input('');
  readonly jumpLatest = output<void>();

  protected readonly fmt = fmtInt;
  /** A partly covered period makes the total and its comparison incomplete: say so next to them. */
  protected readonly partialText = computed(() => partialPeriodText(this.insight()));
  private readonly prevTotal = computed(() => this.insight().totals.prev?.total ?? null);
  protected readonly compareText = computed(() => {
    const prev = this.prevTotal();
    return prev === null ? null : `vs ${fmtInt(prev)} ${comparisonPhrase(this.insight().period)}`;
  });
  /** The API's count change (shown alone when delta_pct is null: a period cut short, a small base). */
  protected readonly delta = computed(() => {
    const t = this.insight().totals;
    const prev = this.prevTotal();
    return t.delta?.total ?? (prev === null ? null : t.total - prev);
  });


  protected readonly splits = computed(() => {
    const t = this.insight().totals;
    const kind = parts(['Issues', t.issues, SERIES_COLOR.issue], ['Enquiries', t.enquiries, SERIES_COLOR.enquiry]);
    const ds = datasetSplit(this.insight(), this.scope());
    const channel = ds?.kind === 'split'
      ? parts(['Walk-ups', ds.walkups, SERIES_COLOR.walkup], ['Incidents', ds.incidents, SERIES_COLOR.incident])
      : null;
    return [
      ...(kind ? [{ title: 'Issues and enquiries', parts: kind }] : []),
      ...(channel ? [{ title: 'Walk-ups and incidents', parts: channel }] : []),
    ];
  });

  protected readonly singleNote = computed(() => {
    const ds = datasetSplit(this.insight(), this.scope());
    return ds?.kind === 'single' ? ds.note : null;
  });

  protected readonly gauge = computed<Gauge | null>(() => {
    const n = this.insight().totals.normal;
    return n ? normalGauge(n, this.insight().totals.total) : null;
  });

  protected readonly emptyReason = computed(() => {
    const stale = this.insight().findings.find((f) => f.kind === 'stale');
    return stale ? stale.text : 'Nothing was logged in this period.';
  });

  protected pct(share: number): string {
    return `${fmt1(share)}%`;
  }
}
