import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowRight, lucideFlaskConical, lucideLock } from '@ng-icons/lucide';
import { Observable, Subject, catchError, debounceTime, distinctUntilChanged, map, of, startWith, switchMap } from 'rxjs';
import { OrgProfileService } from '../../../core/org-profile.service';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { explainLines } from '../explore/explore-format';
import { Rule, RuleIn, RulePreview, RuleTest } from '../models';
import { formatDay } from '../state/period';
import { fmtInt } from '../ui/chart-math';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';
import {
  KIND_LABEL, PatternMode, RULE_WINDOW_DAYS, RuleKind, patternError, patternMatches, patternToWords, previewSummary,
  switchPatternMode, testVerdict, wordsToPattern,
} from './rules-model';

type Preview = { key: string; status: 'loading' } | { key: string; status: 'ok'; data: RulePreview } | { key: string; status: 'error'; error: string };
type TestState = { status: 'idle' } | { status: 'ok'; data: RuleTest } | { status: 'error'; error: string };

export interface RulePrefill {
  label: string;
  pattern: string;
}

const KIND_OPTIONS: SegmentOption[] = [{ value: 'topic', label: 'Topic' }, { value: 'app', label: 'Application' }];
const MODE_OPTIONS: SegmentOption[] = [{ value: 'words', label: 'Words' }, { value: 'regex', label: 'Regex' }];
const DEFAULT_PRIORITY = 100;
const TEST_DEBOUNCE_MS = 400;

/** New / edit rule form: Words or Regex, live test against the saved rules, preview of the impact before saving. */
@Component({
  selector: 'app-rule-editor',
  standalone: true,
  imports: [FormsModule, NgIcon, SegmentedComponent],
  providers: [provideIcons({ lucideArrowRight, lucideFlaskConical, lucideLock })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="editor" (ngSubmit)="save()">
      <div class="field">
        <span class="lbl" id="re-kind">Sets the</span>
        @if (locked()) {
          <p class="static">{{ kindLabel[kind()] }}</p>
        } @else {
          <tk-segmented label="Rule kind" [options]="kindOptions" [value]="kind()" (change)="setKind($event)" />
        }
      </div>
      <div class="field">
        <label class="lbl" for="re-label">Label</label>
        <input id="re-label" class="input" name="label" list="re-labels" required maxlength="160" autocomplete="off"
          [placeholder]="kind() === 'topic' ? 'e.g. Printer Issue' : 'e.g. Microsoft Outlook'" [ngModel]="label()" (ngModelChange)="label.set($event)" />
        <datalist id="re-labels">@for (l of labelOptions(); track l) {<option [value]="l"></option>}</datalist>
      </div>
      <div class="field">
        <div class="lbl-row">
          <span class="lbl">Match</span>
          @if (!locked()) {<tk-segmented label="Pattern mode" [options]="modeOptions" [value]="mode()" (change)="setMode($event)" />}
        </div>
        @if (locked()) {
          <code class="pattern">{{ pattern() }}</code>
          <p class="note with-icon"><ng-icon name="lucideLock" size="13" aria-hidden="true" /><span>Shipped rules keep their pattern so an update can't bring the old one back. Disable this rule and add a new one to match differently.</span></p>
        } @else if (mode() === 'words') {
          <label class="visually-hidden" for="re-words">Words or phrases</label>
          <input id="re-words" class="input" name="words" autocomplete="off" placeholder="paper jam, toner, printer offline"
            [ngModel]="words()" (ngModelChange)="words.set($event)" />
          <p class="note">Comma-separated words or phrases, matched as whole words in any case.
            @if (pattern()) {<span class="gen">Pattern <code>{{ pattern() }}</code></span>}</p>
        } @else {
          <label class="visually-hidden" for="re-regex">Regular expression</label>
          <input id="re-regex" class="input mono" name="regex" autocomplete="off" spellcheck="false" placeholder="\\bprint(er|ing)\\b"
            [ngModel]="regex()" (ngModelChange)="regex.set($event)" />
          <p class="note">Capitals don't matter. The pattern can match anywhere in the description.</p>
        }
        @if (modeNote()) {<p class="note warn">{{ modeNote() }}</p>}
        @if (pattern() && patternProblem()) {<p class="note err" role="alert">{{ patternProblem() }}</p>}
      </div>
      <div class="field narrow">
        <label class="lbl" for="re-priority">Priority</label>
        <input id="re-priority" class="input mono" type="number" name="priority" min="0" max="10000" required
          [ngModel]="priority()" (ngModelChange)="priority.set(+$event)" />
        <p class="note">Lower runs first; the first matching rule sets the {{ kindLabel[kind()].toLowerCase() }}.{{ priorityHint() }}</p>
      </div>

      <section class="panel" aria-labelledby="re-test-h">
        <h3 id="re-test-h"><ng-icon name="lucideFlaskConical" size="15" aria-hidden="true" />Try it on a description</h3>
        <label class="visually-hidden" for="re-test">Ticket description to test</label>
        <textarea id="re-test" class="input" name="test" rows="3" placeholder="Paste a ticket description"
          [ngModel]="testText()" (ngModelChange)="testText.set($event)"></textarea>
        @if (verdict(); as v) {<p class="verdict enter-fade" [class]="v.tone" aria-live="polite">{{ v.text }}</p>}
        @switch (test().status) {
          @case ('ok') {
            <dl class="trace">
              @for (l of traceLines(); track l.field) {
                <div><dt>{{ l.field }}</dt><dd><strong>{{ l.value }}</strong> <span>{{ l.how }}</span>
                  @if (l.pattern) {<code>{{ l.pattern }}</code>}</dd></div>
              }
            </dl>
            <p class="note">With the rules saved now.</p>
          }
          @case ('error') {<p class="note err" role="alert">{{ testError() }}</p>}
        }
      </section>

      <section class="panel" aria-labelledby="re-prev-h" aria-live="polite">
        <div class="lbl-row">
          <h3 id="re-prev-h">Impact</h3>
          <button type="button" class="btn btn-sm" [disabled]="!canPreview()" (click)="runPreview()">
            {{ preview()?.status === 'loading' ? 'Previewing...' : 'Preview impact' }}</button>
        </div>
        @switch (preview()?.status) {
          @case ('ok') {
            @if (previewData(); as p) {
              <p class="summary enter-fade">{{ summary(p) }}</p>
              @if (p.moves.length) {
                <ul class="moves">
                  @for (m of p.moves; track m.from + m.to) {
                    <li><span class="from">{{ m.from }}</span><ng-icon name="lucideArrowRight" size="13" aria-label="to" /><span>{{ m.to }}</span><span class="n">{{ fmt(m.count) }}</span></li>
                  }
                </ul>
              }
              @if (p.samples.length) {
                <ul class="samples">
                  @for (s of p.samples; track $index) {
                    <li><span class="meta">{{ s.number }}, {{ day(s.opened) }}: @if (s.from === s.to) {<span>stays {{ s.to }}</span>} @else {<span>{{ s.from }} to {{ s.to }}</span>}</span><span class="desc">{{ s.description }}</span></li>
                  }
                </ul>
              }
              <p class="note">@if (p.left) {Only the newest {{ fmt(p.scanned) }} of {{ fmt(p.scanned + p.left) }} tickets from the last 12 months were checked, so the full numbers are higher. } @else {{{ fmt(p.scanned) }} tickets from the last 12 months checked. }AI and manual labels never change.</p>
            }
          }
          @case ('error') {<p class="note err" role="alert">{{ previewError() }}</p>}
          @default {<p class="note">See which tickets this rule would relabel before you save it.</p>}
        }
      </section>

      <footer>
        <p class="status">{{ saveHint() }}</p>
        @if (saveError()) {<p class="note err" role="alert">{{ saveError() }}</p>}
        <div class="buttons">
          <button type="button" class="btn btn-ghost" (click)="closed.emit()">Cancel</button>
          <button type="submit" class="btn btn-primary" [disabled]="!canSave()">{{ saving() ? 'Saving...' : rule() ? 'Save changes' : 'Add rule' }}</button>
        </div>
      </footer>
    </form>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100%; }
    .editor { flex: 1; display: flex; flex-direction: column; gap: var(--s4); }
    .field { display: flex; flex-direction: column; gap: var(--s1); }
    .field.narrow .input { max-width: 160px; }
    .lbl { color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; }
    .lbl-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s2); }
    .input { height: var(--ta-ctl-h); padding: 0 12px; border-radius: var(--ta-ctl-r); font-size: var(--t-small); }
    textarea.input { height: auto; padding: 10px 12px; resize: vertical; }
    .mono, code { font-family: var(--font-mono); }
    .static { margin: 0; font-weight: 600; }
    .pattern { display: block; padding: 10px 12px; border-radius: var(--ta-ctl-r); background: var(--inset); box-shadow: var(--neu-inset); color: var(--ink-2); font-size: var(--t-small); overflow-wrap: anywhere; }
    .note { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .note.with-icon { flex-wrap: nowrap; align-items: flex-start; }
    .with-icon ng-icon { flex: none; margin-top: 2px; }
    .note.warn { color: var(--warn); }
    .note.err { color: var(--danger); }
    .gen code, .trace code { padding: 1px 6px; border-radius: 4px; background: var(--inset); color: var(--ink-2); font-size: 12.5px; overflow-wrap: anywhere; }
    .panel { display: flex; flex-direction: column; gap: var(--s2); padding: var(--s4); border: 1px solid var(--line); border-radius: var(--r2); background: var(--panel); }
    h3 { display: flex; align-items: center; gap: 7px; font-size: var(--t-body); font-weight: 600; letter-spacing: 0; }
    .verdict { margin: 0; padding: 6px 10px; border-radius: var(--r1); font-size: var(--t-small); font-weight: 600; transition: background-color var(--dur-2), color var(--dur-2); }
    .verdict.win { color: var(--ok); background: color-mix(in srgb, var(--ok) 12%, transparent); }
    .verdict.lose { color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
    .verdict.miss { color: var(--ink-2); background: var(--inset); }
    .trace { display: flex; flex-direction: column; gap: 4px; margin: 0; font-size: var(--t-small); }
    .trace div { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: var(--s2); }
    dt { color: var(--ink-3); }
    dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin: 0; color: var(--ink-2); overflow-wrap: anywhere; }
    dd strong { color: var(--ink); font-weight: 600; }
    .summary { margin: 0; color: var(--ink); font-size: var(--t-body); font-weight: 600; }
    .moves, .samples { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: var(--t-small); }
    .moves li { display: flex; align-items: center; gap: var(--s1); color: var(--ink); }
    .moves .from { color: var(--ink-2); }
    .moves ng-icon { color: var(--ink-3); flex: none; }
    .moves .n { margin-left: auto; font-family: var(--font-mono); font-weight: 600; }
    .samples li { display: flex; flex-direction: column; padding: 6px 10px; border-radius: var(--r1); background: var(--inset); }
    .meta { color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; }
    .desc { color: var(--ink-2); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
    /* pinned to the drawer's bottom edge, short form or long */
    footer {
      position: sticky; bottom: calc(-1 * var(--s4)); display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2);
      margin: auto calc(-1 * var(--s5)) calc(-1 * var(--s4)); padding: var(--s3) var(--s5) calc(var(--s3) + env(safe-area-inset-bottom, 0px));
      border-top: 1px solid var(--line); background: var(--popover);
    }
    .status { flex: 1 1 200px; margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .buttons { display: flex; gap: var(--s2); margin-left: auto; }
    .btn-primary:disabled { box-shadow: none; }
    @media (max-width: 600px) {
      .buttons { flex: 1 1 100%; }
      .buttons .btn { flex: 1; }
    }
  `,
})
export class RuleEditorComponent implements OnInit {
  private readonly org = inject(OrgProfileService);
  readonly rule = input<Rule | null>(null);
  readonly prefill = input<RulePrefill | null>(null);
  readonly rules = input<Rule[]>([]);
  readonly saved = output<Rule>();
  readonly closed = output<void>();

  private readonly api = inject(TicketsApi);
  protected readonly kindOptions = KIND_OPTIONS;
  protected readonly modeOptions = MODE_OPTIONS;
  protected readonly kindLabel = KIND_LABEL;
  protected readonly fmt = fmtInt;
  protected readonly summary = previewSummary;

  protected readonly kind = signal<RuleKind>('topic');
  protected readonly label = signal('');
  protected readonly mode = signal<PatternMode>('words');
  protected readonly words = signal('');
  protected readonly regex = signal('');
  protected readonly priority = signal(DEFAULT_PRIORITY);
  protected readonly modeNote = signal('');
  protected readonly testText = signal('');
  protected readonly preview = signal<Preview | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');

  protected readonly locked = computed(() => this.rule()?.shipped ?? false);
  protected readonly pattern = computed(() => {
    if (this.locked()) return this.rule()?.pattern ?? '';
    return this.mode() === 'words' ? wordsToPattern(this.words()) : this.regex().trim();
  });
  protected readonly patternProblem = computed(() => patternError(this.pattern()));
  protected readonly draft = computed<RuleIn>(() => ({
    kind: this.kind(), pattern: this.pattern(), label: this.label().trim(), priority: this.priority(),
    enabled: this.rule()?.enabled ?? true,
  }));
  private readonly draftKey = computed(() => JSON.stringify({ ...this.draft(), id: this.rule()?.id ?? null }));
  private readonly valid = computed(() => {
    const p = this.priority();
    return !!this.draft().label && !this.patternProblem() && Number.isInteger(p) && p >= 0 && p <= 10000;
  });
  protected readonly canPreview = computed(() => this.valid() && this.preview()?.status !== 'loading');
  private readonly previewed = computed(() => {
    const p = this.preview();
    return p?.status === 'ok' && p.key === this.draftKey();
  });
  protected readonly canSave = computed(() => this.valid() && this.previewed() && !this.saving());
  protected readonly previewData = computed(() => {
    const p = this.preview();
    return p?.status === 'ok' ? p.data : null;
  });
  protected readonly previewError = computed(() => {
    const p = this.preview();
    return p?.status === 'error' ? p.error : '';
  });
  protected readonly saveHint = computed(() => {
    if (!this.valid()) return 'Fill in a label and a pattern that works.';
    if (this.previewed()) return 'Tickets keep their labels until you apply the rules.';
    return this.preview()?.status === 'ok' ? 'You changed the rule. Preview it again to save.' : 'Preview the impact before you save.';
  });

  protected readonly labelOptions = computed(() =>
    [...new Set(this.rules().filter((r) => r.kind === this.kind()).map((r) => r.label))].sort((a, b) => a.localeCompare(b)),
  );
  protected readonly priorityHint = computed(() => {
    const ps = this.rules().filter((r) => r.kind === this.kind() && r.shipped).map((r) => r.priority);
    return ps.length ? ` Shipped ${this.kind() === 'topic' ? 'topic' : 'application'} rules use ${Math.min(...ps)}-${Math.max(...ps)}.` : '';
  });

  protected readonly test = toSignal(
    toObservable(this.testText).pipe(
      debounceTime(TEST_DEBOUNCE_MS),
      map((t) => t.trim()),
      distinctUntilChanged(),
      switchMap((text) => (text ? this.runTest(text) : of<TestState>({ status: 'idle' }))),
    ),
    { initialValue: { status: 'idle' } as TestState },
  );
  protected readonly traceLines = computed(() => {
    const t = this.test();
    return t.status === 'ok' ? explainLines(t.data.trace, this.org.words()) : [];
  });
  protected readonly testError = computed(() => {
    const t = this.test();
    return t.status === 'error' ? t.error : '';
  });
  protected readonly verdict = computed(() => {
    const t = this.test();
    const matches = patternMatches(this.pattern(), this.testText());
    if (t.status !== 'ok' || matches === null) return null;
    const d = this.draft();
    return testVerdict({ kind: d.kind, label: d.label, priority: d.priority, ruleId: this.rule()?.id ?? null }, matches, t.data);
  });

  private readonly preview$ = new Subject<{ key: string; body: RuleIn & { rule_id?: number } }>();

  constructor() {
    this.preview$
      .pipe(
        switchMap(({ key, body }) =>
          this.api.previewRule(body, RULE_WINDOW_DAYS).pipe(
            map((data): Preview => ({ key, status: 'ok', data })),
            catchError((e: unknown) => of<Preview>({ key, status: 'error', error: apiErrorMessage(e, 'Could not preview this rule. Check the pattern.') })),
            startWith<Preview>({ key, status: 'loading' }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((p) => this.preview.set(p));
  }

  ngOnInit(): void {
    const r = this.rule();
    const pattern = r?.pattern ?? this.prefill()?.pattern ?? '';
    const words = patternToWords(pattern);
    this.kind.set(r?.kind ?? 'topic');
    this.label.set(r?.label ?? this.prefill()?.label ?? '');
    this.priority.set(r?.priority ?? DEFAULT_PRIORITY);
    this.mode.set(words !== null || !pattern ? 'words' : 'regex');
    this.words.set(words ?? '');
    this.regex.set(pattern);
  }

  protected setKind(v: string): void {
    this.kind.set(v === 'app' ? 'app' : 'topic');
  }

  protected setMode(v: string): void {
    const next = switchPatternMode({ mode: this.mode(), words: this.words(), regex: this.regex() }, v === 'regex' ? 'regex' : 'words');
    this.words.set(next.words);
    this.regex.set(next.regex);
    this.modeNote.set(next.note);
    this.mode.set(next.mode);
  }

  protected day(opened: string | null): string {
    return opened ? formatDay(opened.slice(0, 10)) : 'no date';
  }

  protected runPreview(): void {
    if (!this.canPreview()) return;
    const id = this.rule()?.id;
    this.preview$.next({ key: this.draftKey(), body: id === undefined ? this.draft() : { ...this.draft(), rule_id: id } });
  }

  protected save(): void {
    if (!this.canSave()) return;
    const r = this.rule();
    this.saving.set(true);
    this.saveError.set('');
    const req: Observable<Rule> = r ? this.api.updateRule(r.id, this.draft()) : this.api.createRule(this.draft());
    req.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.saved.emit(saved);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(apiErrorMessage(e, 'Could not save the rule.'));
      },
    });
  }

  private runTest(text: string): Observable<TestState> {
    return this.api.testRule({ text }).pipe(
      map((data): TestState => ({ status: 'ok', data })),
      catchError((e: unknown) => of<TestState>({ status: 'error', error: apiErrorMessage(e, 'Could not test the text.') })),
    );
  }
}
