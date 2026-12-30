import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CountUpDirective } from '../../../core/count-up.directive';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucidePlus, lucideRotateCw, lucideSparkles } from '@ng-icons/lucide';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { suggestPattern } from '../explore/explore-format';
import { PeriodQuery, RankRow, Scope } from '../models';
import { createLoader } from '../state/loader';
import { addDays, toIso } from '../state/period';
import { TicketsStore, sharedView, toQueryParams } from '../state/tickets-store';
import { BarListComponent } from '../ui/bar-list.component';
import { fmtInt } from '../ui/chart-math';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { refreshTicketData } from './refresh-data';
import { plural } from './sources-model';
import { HOSTED } from '../../../core/edition';

type Window = '90d' | '12m' | 'all';
type AiStep = { step: 'idle' } | { step: 'counting' } | { step: 'confirm'; count: number } | { step: 'running'; count: number }
  | { step: 'done'; candidates: number; updated: number; incomplete: boolean } | { step: 'error'; error: string };

const WINDOW_DAYS: Record<Exclude<Window, 'all'>, number> = { '90d': 90, '12m': 365 };
const WINDOWS: SegmentOption[] = [{ value: '90d', label: 'Last 90 days' }, { value: '12m', label: 'Last 12 months' }, { value: 'all', label: 'All time' }];
const SCOPES: SegmentOption[] = [{ value: '', label: 'All' }, { value: 'interaction', label: 'Walk-ups' }, { value: 'incident', label: 'Incidents' }];

/** Settings > Data quality: how much falls back, which labels, repeated texts worth a rule, AI assist. */
@Component({
  selector: 'app-settings-quality',
  standalone: true,
  imports: [NgIcon, CountUpDirective, BarListComponent, EmptyStateComponent, SegmentedComponent, ConfirmDialogComponent],
  providers: [provideIcons({ lucideCircleAlert, lucidePlus, lucideRotateCw, lucideSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card head enter" aria-labelledby="q-title">
      <div>
        <h2 id="q-title">Data quality</h2>
        <p class="sub">When no rule matches a ticket, it gets a category or a general label instead. The fewer of these you have, the sharper your rankings.</p>
      </div>
      <div class="controls">
        <tk-segmented label="Dataset" [options]="scopes" [value]="scope()" (change)="setScope($event)" />
        <tk-segmented label="Period" [options]="windows" [value]="window()" (change)="setWindow($event)" />
      </div>
    </section>

    @if (error()) {
      <div class="card error enter" role="alert">
        <ng-icon name="lucideCircleAlert" size="20" aria-hidden="true" /><p>{{ error() }}</p>
        <button type="button" class="btn" (click)="retry()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
      </div>
    } @else {
      @if (data(); as d) {
        <div class="grid" [class.busy]="loading()" [attr.aria-busy]="loading()">
          <section class="card hero enter" style="--i: 1" aria-labelledby="q-fallback">
            <h3 id="q-fallback">No rule matched</h3>
            <p class="big" [appCountUp]="d.t.pct" countUpFormat="pct1"></p>
            <p class="lede">of {{ count(d.t.total) }}: {{ fmt(d.t.fallback) }} got a category or general label instead of a rule's topic.</p>
            @if (d.t.total) {
              <div class="meter" role="img" [attr.aria-label]="meterLabel()">
                @for (s of segments(); track s.key) {<span [class]="s.key" [style.flex-grow]="s.value"></span>}
              </div>
              <ul class="legend">
                @for (s of segments(); track s.key) {<li><span class="key" [class]="s.key"></span>{{ s.label }} <b>{{ fmt(s.value) }}</b></li>}
              </ul>
            }
            <p class="facts">AI-labelled <b>{{ fmt(d.t.ai) }}</b>, set manually <b>{{ fmt(d.t.manual) }}</b>, no description <b>{{ fmt(d.t.unclassified) }}</b></p>
          </section>

          <section class="card ai enter" style="--i: 2" aria-labelledby="q-ai">
            <h3 id="q-ai"><ng-icon name="lucideSparkles" size="16" aria-hidden="true" />AI assist</h3>
            <p class="big plain" [appCountUp]="d.rep.ai_candidates"></p>
            <p class="lede">tickets AI could label: no rule matched them, or they are about software but name no application. AI labels stay when you apply the rules again.</p>
            @if (store.isManager()) {
              <button type="button" class="btn btn-primary run" [disabled]="!d.rep.ai_candidates || ai().step === 'counting'" (click)="askAi()">
                {{ ai().step === 'counting' ? 'Counting...' : 'Classify with AI' }}</button>
              @if (aiNote(); as n) {<p class="note" [class.err]="ai().step === 'error'" role="status">{{ n }}</p>}
            } @else {
              <p class="note">Managers can run AI classification.</p>
            }
          </section>

          <section class="card half enter" style="--i: 3" aria-labelledby="q-labels">
            <h3 id="q-labels">No rule matched, by label</h3>
            <p class="hint">Select a label to see its tickets in Explore.</p>
            @if (labelRows().length) {
              <tk-bar-list [rows]="labelRows()" [limit]="12" [total]="d.t.fallback" [showSplit]="false" [showDelta]="false"
                label="Tickets no rule matched, by label" (pick)="explore($event)" />
            } @else {
              <tk-empty-state title="Nothing to fix here" text="Every ticket in this period matched a rule." />
            }
          </section>

          <section class="card half enter" style="--i: 4" aria-labelledby="q-repeat">
            <h3 id="q-repeat">Repeated descriptions</h3>
            <p class="hint">Tickets with the same text that no rule matched. One rule would catch them all.</p>
            @if (d.rep.repeated.length) {
              <ol class="repeats">
                @for (r of d.rep.repeated; track r.text) {
                  <li>
                    <span class="n">{{ fmt(r.count) }}<span class="x"> times</span></span>
                    <span class="text" [title]="r.text">{{ r.text }}</span>
                    @if (store.isManager()) {
                      <button type="button" class="btn btn-sm btn-ghost create" (click)="createRule(r.text)" [attr.aria-label]="'Create a rule for: ' + r.text">
                        <ng-icon name="lucidePlus" size="14" aria-hidden="true" />Create rule</button>
                    }
                  </li>
                }
              </ol>
            } @else {
              <tk-empty-state title="No repeated texts" text="No description appears twice among the tickets no rule matched." />
            }
          </section>
        </div>
      } @else {
        <p class="visually-hidden" role="status">Loading data quality...</p>
        <div class="grid" aria-hidden="true">
          <span class="skeleton sk hero"></span><span class="skeleton sk ai"></span><span class="skeleton sk half tall"></span><span class="skeleton sk half tall"></span>
        </div>
      }
    }

    @if (store.isManager()) {
      <app-settings-confirm [open]="confirmOpen()" [title]="'Classify ' + count(aiCount()) + ' with AI?'" confirmLabel="Classify with AI"
        busyLabel="Classifying..." [busy]="ai().step === 'running'" (confirmed)="runAi()" (cancelled)="ai.set({ step: 'idle' })">
        <p>AI labels the topic, kind and application of {{ count(aiCount()) }} that the rules could not classify ({{ scopeLabel() }}, {{ windowLabel() }}). AI labels stay when you apply the rules again.</p>
      </app-settings-confirm>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ta-gap, var(--s4)); }
    .card { display: flex; flex-direction: column; gap: var(--s2); padding: var(--ta-pad); min-width: 0; }
    .head { flex-direction: row; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--s3) var(--s4); }
    .head > div:first-child { flex: 1 1 320px; min-width: 0; }
    h2 { font-size: var(--t-h2); font-weight: 600; }
    .sub { margin: 4px 0 0; max-width: 72ch; color: var(--ink-3); font-size: var(--t-small); line-height: 1.5; }
    .controls { display: flex; flex-wrap: wrap; gap: var(--s2); max-width: 100%; }
    .grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--ta-gap, var(--s4)); transition: opacity var(--dur-2) var(--ease-out); }
    .grid.busy { opacity: 0.6; }
    .hero { grid-column: span 7; }
    .ai { grid-column: span 5; }
    .half { grid-column: 1 / -1; }
    h3 { display: flex; align-items: center; gap: 7px; font-size: var(--t-h2); font-weight: 600; letter-spacing: 0; }
    .big {
      margin: var(--s1) 0 0; font-family: var(--font-figure); font-size: var(--t-kpi); font-weight: var(--w-figure); line-height: 1.1;
      letter-spacing: -0.04em; font-variant-numeric: tabular-nums; color: var(--warn); min-height: 1.1em;
    }
    .plain { color: var(--ink); }
    .lede { margin: 0; max-width: 60ch; color: var(--ink-2); font-size: var(--t-body); line-height: 1.5; }
    .meter { display: flex; gap: 2px; height: 12px; margin-top: var(--s2); border-radius: 4px; overflow: hidden; }
    .meter span { min-width: 2px; transform-origin: left; animation: grow var(--dur-4) var(--ease-out) backwards; }
    .meter span, .key { background: var(--ink-4); }
    .meter .demand, .key.demand { background: var(--line-strong); }
    .meter .fallback, .key.fallback { background: var(--warn); }
    .meter .context, .key.context { background: var(--ink-4); }
    @keyframes grow { from { transform: scaleX(0); } }
    .legend { display: flex; flex-wrap: wrap; gap: 4px var(--s4); margin: 0; padding: 0; list-style: none; color: var(--ink-3); font-size: var(--t-small); }
    .legend li { display: inline-flex; align-items: center; gap: 6px; }
    .key { width: 10px; height: 10px; border-radius: 2px; }
    b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .facts { margin: auto 0 0; padding-top: var(--s2); color: var(--ink-3); font-size: var(--t-small); }
    .run { align-self: flex-start; margin-top: auto; }
    .note { margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .note.err { color: var(--danger); }
    .hint { margin: 0 0 var(--s2); color: var(--ink-3); font-size: var(--t-small); }
    .repeats { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .repeats li {
      display: grid; grid-template-columns: 9ch minmax(0, 1fr) auto; align-items: center; gap: var(--s3);
      min-height: 44px; padding: 4px 6px 4px 8px; border-radius: var(--r1); font-size: var(--t-small);
      transition: background-color var(--dur-1) var(--ease-out);
    }
    .repeats .n { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; color: var(--ink); text-align: right; white-space: nowrap; }
    .x { color: var(--ink-3); font-family: var(--font-ui); font-weight: 400; }
    .repeats .text {
      color: var(--ink-2); line-height: 1.4; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
    }
    @media (hover: hover) {
      .repeats li:hover { background: var(--raise); }
      .create { opacity: 0; transition: opacity var(--dur-1) var(--ease-out); }
      .repeats li:hover .create, .repeats li:focus-within .create { opacity: 1; }
    }
    .error { flex-direction: row; align-items: center; gap: var(--s3); color: var(--danger); }
    .error p { flex: 1; margin: 0; color: var(--ink-2); }
    .sk { height: 260px; border-radius: var(--r3); }
    .sk.tall { height: 420px; }
    @media (min-width: 1600px) { .half { grid-column: span 6; } }
    @media (max-width: 1100px) { .hero, .ai, .half { grid-column: 1 / -1; } }
    @media (max-width: 600px) {
      .repeats li { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'n act' 'text text'; gap: 2px var(--s2); padding: var(--s2) 0; }
      .repeats .n { grid-area: n; text-align: left; }
      .repeats .text { grid-area: text; }
      .create { grid-area: act; }
    }
  `,
})
export class QualityComponent {
  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  private readonly router = inject(Router);

  protected readonly scopes = SCOPES;
  protected readonly windows = WINDOWS;
  protected readonly scope = signal<Scope>('');
  protected readonly window = signal<Window>('12m');
  protected readonly ai = signal<AiStep>({ step: 'idle' });
  protected readonly fmt = fmtInt;

  protected readonly query = computed<PeriodQuery>(() => {
    const w = this.window();
    if (w === 'all') return { scope: this.scope(), date_from: '', date_to: '' };
    const today = this.store.today();
    return { scope: this.scope(), date_from: toIso(addDays(today, 1 - WINDOW_DAYS[w])), date_to: toIso(today) };
  });
  private readonly qualityLoader = createLoader(this.query, (q) => this.api.quality(q), 'Could not load the data quality report.');
  /** Totals and the fallback share come from the same insight every view uses. */
  private readonly insightLoader = createLoader(
    this.query,
    (q) => this.api.insight({ ...q, compare: 'none', noise: 'show' }),
    'Could not load ticket totals.',
  );
  protected readonly report = this.qualityLoader.data;
  protected readonly loading = computed(() => this.qualityLoader.loading() || this.insightLoader.loading());
  protected readonly error = computed(() => this.qualityLoader.error() ?? this.insightLoader.error());

  protected readonly totals = computed(() => {
    const i = this.insightLoader.data();
    if (!i) return null;
    const { total, by_class } = i.totals;
    const q = i.quality;
    return { total, pct: q.fallback_pct, fallback: by_class.fallback, byClass: by_class, ai: q.ai_labelled, manual: q.manual, unclassified: q.unclassified };
  });
  protected readonly data = computed(() => {
    const t = this.totals();
    const rep = this.report();
    return t && rep ? { t, rep } : null;
  });
  protected readonly segments = computed(() => {
    const c = this.totals()?.byClass;
    if (!c) return [];
    return [
      { key: 'demand', label: 'Classified by rules', value: c.demand },
      { key: 'fallback', label: 'No rule matched', value: c.fallback },
      { key: 'context', label: 'Alerts & facilities', value: c.context },
    ];
  });
  protected readonly meterLabel = computed(() => this.segments().map((s) => `${s.label}: ${fmtInt(s.value)}`).join(', '));
  protected readonly labelRows = computed<RankRow[]>(() => {
    const rows = this.report()?.fallback_by_label ?? [];
    const total = this.totals()?.fallback ?? 0;
    return rows.map((r) => ({
      label: r.label, count: r.count, prev: null, delta: null, delta_pct: null, issues: 0, enquiries: 0,
      share: total ? Math.round((r.count / total) * 1000) / 10 : 0, cls: 'fallback', new: false,
    }));
  });

  protected readonly confirmOpen = computed(() => ['confirm', 'running'].includes(this.ai().step));
  protected readonly aiCount = computed(() => {
    const a = this.ai();
    return a.step === 'confirm' || a.step === 'running' ? a.count : 0;
  });
  protected readonly aiNote = computed(() => {
    const a = this.ai();
    if (a.step === 'done') {
      const note = `AI labelled ${fmtInt(a.updated)} of ${this.count(a.candidates)}.`;
      if (!a.incomplete) return note;
      return `${note} ${HOSTED ? 'There is a limit on how many it can label a minute and a day. Do the rest later.' : 'The AI service did not answer for some of them.'}`;
    }
    return a.step === 'error' ? a.error : '';
  });
  protected readonly scopeLabel = computed(() => SCOPES.find((s) => s.value === this.scope())?.label.toLowerCase() ?? 'all');
  protected readonly windowLabel = computed(() => WINDOWS.find((w) => w.value === this.window())?.label.toLowerCase() ?? '');

  protected count(n: number): string {
    return plural(n, 'ticket');
  }

  protected setScope(v: string): void {
    this.scope.set(v === 'interaction' || v === 'incident' ? v : '');
  }

  protected setWindow(v: string): void {
    this.window.set(v === '90d' || v === 'all' ? v : '12m');
  }

  protected retry(): void {
    [this.qualityLoader, this.insightLoader].filter((l) => l.error()).forEach((l) => l.retry());
  }

  /** Explore the label's tickets over this page's dataset and period. */
  protected explore(topic: string): void {
    const q = this.query();
    const view = { ...sharedView(this.store.view()), scope: q.scope, from: q.date_from, to: q.date_to, noise: 'show' as const, filters: { topic } };
    this.router.navigate(['/tickets/explore'], { queryParams: toQueryParams(view) });
  }

  protected createRule(text: string): void {
    this.router.navigate([], {
      queryParams: { section: 'rules', new: 1, label: null, pattern: suggestPattern(text) },
      queryParamsHandling: 'merge',
    });
  }

  /** Count the candidates fresh, then confirm with that number. */
  protected askAi(): void {
    this.ai.set({ step: 'counting' });
    this.api.aiCandidates(this.query()).subscribe({
      next: ({ count }) => this.ai.set(count ? { step: 'confirm', count } : { step: 'done', candidates: 0, updated: 0, incomplete: false }),
      error: (e: unknown) => this.ai.set({ step: 'error', error: apiErrorMessage(e, 'Could not count the tickets AI could label. Try again.') }),
    });
  }

  protected runAi(): void {
    const a = this.ai();
    if (a.step !== 'confirm') return;
    this.ai.set({ step: 'running', count: a.count });
    this.api.aiClassify(this.query()).subscribe({
      next: ({ candidates, updated, incomplete }) => {
        this.ai.set({ step: 'done', candidates, updated, incomplete });
        this.qualityLoader.retry();
        this.insightLoader.retry();
        refreshTicketData(this.store);
      },
      error: (e: unknown) => this.ai.set({ step: 'error', error: apiErrorMessage(e, 'AI could not classify the tickets. Try again.') }),
    });
  }
}
