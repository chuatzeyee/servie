import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideChevronUp, lucideLoaderCircle, lucideRefreshCw, lucideSparkles } from '@ng-icons/lucide';
import { Subject, catchError, map, of, switchMap } from 'rxjs';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { Analysis, InsightQuery } from '../models';
import { formatDay } from '../state/period';
import { MdBlock, parseMarkdown } from './markdown';

type Outcome =
  | { key: string; ok: true; query: InsightQuery; analysis: Analysis }
  | { key: string; ok: false; error: string };

/** A generated narrative and the view it describes, so a host can carry it to the deck's closing slide. */
export interface GeneratedSummary {
  query: InsightQuery;
  analysis: Analysis;
}

const PROVIDER_LABEL: Record<string, string> = { local: 'Built-in analyser', azure: 'Azure OpenAI', openai: 'AI service' };

const keyOf = (q: InsightQuery): string => JSON.stringify(q);
/** Narratives longer than this open clamped; block entrances stagger up to MAX_STAGGER. */
const CLAMP_CHARS = 900;
const MAX_STAGGER = 8;
let nextId = 0;

/** "3 Oct 2026, 09:05" from a naive local ISO datetime. */
function stamp(iso: string | undefined): string {
  if (!iso || iso.length < 16) return '';
  return `${formatDay(iso.slice(0, 10))}, ${iso.slice(11, 16)}`;
}

/** AI narrative for the current view, generated on request; forgotten as soon as the view changes. */
@Component({
  selector: 'app-brief-ai-summary',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet],
  providers: [provideIcons({ lucideChevronDown, lucideChevronUp, lucideLoaderCircle, lucideRefreshCw, lucideSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="body" [attr.aria-busy]="busy()">
      @if (shown(); as a) {
        <!-- keyed by generation time: a new summary replaces the old one and rises in block by block -->
        @for (gen of [a.generated_at]; track gen) {
          <div class="md" [class.clamped]="long() && !expanded()" [class.stale]="busy()" [id]="mdId">
            @for (b of blocks(); track $index; let i = $index) {
              @switch (b.kind) {
                @case ('h') {<h3 class="enter" [style.--i]="stagger(i)"><ng-container *ngTemplateOutlet="spans; context: { $implicit: b.spans }" /></h3>}
                @case ('p') {<p class="enter" [style.--i]="stagger(i)"><ng-container *ngTemplateOutlet="spans; context: { $implicit: b.spans }" /></p>}
                @case ('ul') {
                  <ul class="enter" [style.--i]="stagger(i)">@for (item of b.items; track $index) {<li><ng-container *ngTemplateOutlet="spans; context: { $implicit: item }" /></li>}</ul>
                }
                @case ('ol') {
                  <ol class="enter" [style.--i]="stagger(i)">@for (item of b.items; track $index) {<li><ng-container *ngTemplateOutlet="spans; context: { $implicit: item }" /></li>}</ol>
                }
              }
            }
          </div>
        }
        @if (long()) {
          <button type="button" class="btn btn-ghost btn-sm more" [attr.aria-expanded]="expanded()" [attr.aria-controls]="mdId"
            (click)="expanded.set(!expanded())">
            <ng-icon [name]="expanded() ? 'lucideChevronUp' : 'lucideChevronDown'" size="15" aria-hidden="true" />
            {{ expanded() ? 'Show less' : 'Show full summary' }}
          </button>
        }
        <div class="foot">
          <span class="meta">{{ providerLabel(a.provider) }}@if (stamp(a.generated_at); as t) {, {{ t }}}</span>
          <button type="button" class="btn btn-ghost generate" [disabled]="busy()" (click)="generate()">
            <ng-icon [name]="busy() ? 'lucideLoaderCircle' : 'lucideRefreshCw'" size="15" [class.spin]="busy()" />
            {{ busy() ? 'Generating...' : 'Regenerate' }}
          </button>
        </div>
      } @else {
        <p class="intro">Get a short summary of this period, written from the numbers on this page.</p>
        @if (error(); as e) {<p class="error" role="alert">{{ e }}</p>}
        <button type="button" class="btn generate" [disabled]="busy()" (click)="generate()">
          <ng-icon [name]="busy() ? 'lucideLoaderCircle' : 'lucideSparkles'" size="16" [class.spin]="busy()" />
          {{ busy() ? 'Generating...' : error() ? 'Try again' : 'Generate summary' }}
        </button>
      }
    </div>
    <ng-template #spans let-spans>
      @for (s of spans; track $index) {
        @if (s.strong) {<strong>{{ s.text }}</strong>} @else if (s.em) {<em>{{ s.text }}</em>} @else {<ng-container>{{ s.text }}</ng-container>}
      }
    </ng-template>
  `,
  styles: `
    :host { display: block; }
    .body { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s3); }
    .intro { margin: 0; color: var(--ink-2); font-size: var(--t-body); max-width: 60ch; }
    .error { margin: 0; color: var(--danger); font-size: var(--t-small); }
    .md {
      max-width: 72ch; color: var(--ink-2); font-size: var(--t-body); line-height: 1.6;
      transition: opacity var(--dur-2, 240ms) var(--ease-out, ease-out);
    }
    /* about twelve lines, then a soft fade and the expander */
    .md.clamped { max-height: 19em; overflow: hidden; mask-image: linear-gradient(#000 70%, transparent); }
    .md.stale { opacity: 0.55; }
    .more { margin-top: calc(-1 * var(--s2)); }
    .md h3 { margin: var(--s3) 0 var(--s1); color: var(--ink); font-size: var(--t-h2); font-weight: 600; }
    .md h3:first-child { margin-top: 0; }
    .md p { margin: 0 0 var(--s2); }
    .md ul, .md ol { margin: 0 0 var(--s2); padding-left: 1.3em; }
    .md li { margin: 2px 0; }
    .md li::marker { color: var(--ink-3); }
    .md strong { color: var(--ink); font-weight: 600; }
    .md em { color: var(--ink-3); }
    .foot {
      display: flex; align-items: center; justify-content: space-between; gap: var(--s3); align-self: stretch;
      padding-top: var(--s3); border-top: 1px solid var(--line-soft);
    }
    .meta { color: var(--ink-3); font-size: var(--t-small); }
    .spin { animation: spin 900ms linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `,
})
export class AiSummaryComponent {
  private readonly api = inject(TicketsApi);
  /** The view the summary describes (scope, period, compare, noise). */
  readonly query = input.required<InsightQuery>();
  /** Each successful generation (it can be added to the deck's closing slide). */
  readonly generated = output<GeneratedSummary>();

  private readonly requests = new Subject<InsightQuery>();
  private readonly outcome = signal<Outcome | null>(null);
  private readonly pendingKey = signal<string | null>(null);
  private readonly key = computed(() => keyOf(this.query()));

  protected readonly busy = computed(() => this.pendingKey() === this.key());
  protected readonly shown = computed(() => {
    const o = this.outcome();
    return o?.ok && o.key === this.key() ? o.analysis : null;
  });
  protected readonly error = computed(() => {
    const o = this.outcome();
    return o && !o.ok && o.key === this.key() ? o.error : null;
  });
  protected readonly blocks = computed<MdBlock[]>(() => parseMarkdown(this.shown()?.analysis ?? ''));
  protected readonly stamp = stamp;
  /** Long narratives open clamped to about twelve lines; each new summary starts clamped again. */
  protected readonly long = computed(() => (this.shown()?.analysis.length ?? 0) > CLAMP_CHARS);
  protected readonly expanded = signal(false);
  protected readonly mdId = `ai-md-${nextId++}`;

  constructor() {
    this.requests
      .pipe(
        switchMap((q) =>
          this.api.analyse(q).pipe(
            map((analysis): Outcome => ({ key: keyOf(q), ok: true, query: q, analysis })),
            catchError((e: unknown) =>
              of<Outcome>({ key: keyOf(q), ok: false, error: apiErrorMessage(e, 'Could not generate the summary.') }),
            ),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((o) => {
        this.outcome.set(o);
        this.pendingKey.set(null);
        this.expanded.set(false);
        if (o.ok) this.generated.emit({ query: o.query, analysis: o.analysis });
      });
  }

  protected generate(): void {
    this.pendingKey.set(this.key());
    this.requests.next(this.query());
  }

  /** Entrance order for a block: the first eight stagger, later ones arrive with the eighth. */
  protected stagger(i: number): number {
    return Math.min(i, MAX_STAGGER);
  }

  protected providerLabel(provider: string): string {
    return PROVIDER_LABEL[provider] ?? provider;
  }
}
