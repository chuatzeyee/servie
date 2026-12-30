import { ChangeDetectionStrategy, Component, computed, inject, model, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert, lucideLoaderCircle, lucideLock, lucidePlus, lucideRotateCw, lucideSearch,
} from '@ng-icons/lucide';
import { Subject, catchError, map, of, switchMap } from 'rxjs';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { Rule } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt } from '../ui/chart-math';
import { DrawerComponent } from '../ui/drawer.component';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';
import { ApplyBarComponent } from './apply-bar.component';
import { ConfirmDialogComponent, askedAbout } from './confirm-dialog.component';
import { RuleEditorComponent, RulePrefill } from './rule-editor.component';
import { refreshTicketData } from './refresh-data';
import { RuleGroupsComponent } from './rule-groups.component';
import { KindFilter, RULE_WINDOW_DAYS, SourceFilter, groupRules } from './rules-model';

interface EditorState {
  rule: Rule | null;
  prefill: RulePrefill | null;
}

type Load<T> = { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; error: string };

const count = (rules: Rule[], keep: (r: Rule) => boolean): number => rules.filter(keep).length;
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7];

/** Settings > Rules: search, filter, grouped rules with hits, inline edit, editor drawer and Apply to all tickets. */
@Component({
  selector: 'app-settings-rules',
  standalone: true,
  imports: [NgIcon, ApplyBarComponent, DrawerComponent, EmptyStateComponent, SegmentedComponent, ConfirmDialogComponent, RuleEditorComponent, RuleGroupsComponent],
  providers: [provideIcons({ lucideCircleAlert, lucideLoaderCircle, lucideLock, lucidePlus, lucideRotateCw, lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card enter" aria-labelledby="rules-h">
      <header class="head">
        <div class="intro">
          <h2 id="rules-h">Classification rules</h2>
          <p class="sub">The rules that are on check each ticket's description, lowest priority number first. The first match sets the topic or application. Hits are the tickets a rule labelled in the last 12 months.</p>
        </div>
        @if (store.isManager()) {
          <button type="button" class="btn btn-primary new" (click)="openEditor(null)"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />New rule</button>
        } @else {
          <p class="ro"><ng-icon name="lucideLock" size="14" aria-hidden="true" />Only managers can change rules.</p>
        }
      </header>

      <div class="filters">
        <tk-segmented label="Rule kind" [options]="kindOptions()" [value]="kind()" (change)="setKind($event)" />
        <tk-segmented label="Rule source" [options]="sourceOptions()" [value]="source()" (change)="setSource($event)" />
      </div>

      <div class="bar">
        <label class="search">
          <ng-icon name="lucideSearch" size="16" aria-hidden="true" />
          <span class="visually-hidden">Search rules</span>
          <input type="search" placeholder="Search rules" [value]="q()" (input)="onSearch($event)" />
          @if (rulesLoad().status === 'ok') {<span class="found" aria-hidden="true">{{ shownText() }}</span>}
        </label>
        @if (rulesLoad().status === 'ok' && groups().length) {
          <div class="cols" aria-hidden="true">
            <span>On</span><span>Rule</span><span class="r">Priority</span>
            <span class="r">@if (counting()) {<ng-icon class="spin" name="lucideLoaderCircle" size="12" />}Hits</span><span>Source</span>
          </div>
        }
      </div>

      @switch (rulesLoad().status) {
        @case ('loading') {
          <p class="visually-hidden" role="status">Loading rules...</p>
          <div class="sk-list" aria-hidden="true">@for (i of skeletonRows; track i) {<span class="skeleton sk-row" [style.--i]="i"></span>}</div>
        }
        @case ('error') {
          <div class="error" role="alert">
            <ng-icon name="lucideCircleAlert" size="18" aria-hidden="true" /><p>{{ rulesError() }}</p>
            <button type="button" class="btn" (click)="loadRules()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
          </div>
        }
        @case ('ok') {
          <p class="visually-hidden" aria-live="polite">{{ liveText() }}</p>
          @if (hitsError()) {<p class="warn" role="status">Could not load the hits. <button type="button" class="link" (click)="loadHits()">Retry</button></p>}
          @if (groups().length) {
            <app-rule-groups [groups]="groups()" [hits]="hits()" [isManager]="store.isManager()" [searching]="q().trim() !== ''"
              (updated)="replace($event)" (openEditor)="openEditor($event)" (remove)="pendingDelete.set($event)" />
          } @else {
            <tk-empty-state title="No rules match" text="Try another search, or clear the filters.">
              <button type="button" class="btn" (click)="clearFilters()">Clear filters</button>
            </tk-empty-state>
          }
        }
      }
    </section>

    @if (store.isManager()) {<app-apply-bar [(pending)]="pending" (applied)="onApplied()" />}

    <tk-drawer [open]="!!editor()" [title]="editorTitle()" [width]="640" (closed)="closeEditor()">
      @if (editor(); as e) {
        <app-rule-editor [rule]="e.rule" [prefill]="e.prefill" [rules]="rules()" (saved)="onSaved($event)" (closed)="closeEditor()" />
      }
    </tk-drawer>

    <app-settings-confirm [open]="!!pendingDelete()" title="Delete this rule?" confirmLabel="Delete rule" busyLabel="Deleting..." tone="danger"
      [busy]="deleting()" [error]="deleteError()" (confirmed)="deleteRule()" (cancelled)="cancelDelete()">
      @if (asked(); as r) {
        <p><strong>{{ r.label }}</strong>: <code>{{ r.pattern }}</code></p>
        <p>This deletes the rule for good. Tickets keep their current labels until you apply the rules.</p>
      }
    </app-settings-confirm>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--ta-gap, var(--s4));
      --rule-cols: 44px minmax(0, 1fr) 64px 72px 76px 96px; /* shared with app-rule-row */
      --rule-gap: 12px;
    }
    .card { container: rules / inline-size; display: flex; flex-direction: column; gap: var(--s4); padding: var(--ta-pad); }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3) var(--s4); }
    .intro { min-width: 0; }
    h2 { font-size: var(--t-h2); font-weight: 600; }
    .sub { margin: 4px 0 0; max-width: 88ch; color: var(--ink-3); font-size: var(--t-small); line-height: 1.5; }
    .new { flex: none; }
    .ro { display: inline-flex; align-items: center; gap: 6px; flex: none; margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .filters { display: flex; flex-wrap: wrap; gap: var(--s2) var(--s3); }
    .filters tk-segmented { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
    /* search and column header stay in view under the chrome while the list scrolls */
    .bar {
      position: sticky; top: var(--sticky-top, 0px); z-index: 3; display: flex; flex-direction: column; gap: var(--s3);
      margin: calc(-1 * var(--s2)) calc(-1 * var(--ta-pad)) calc(-1 * var(--s4)); padding: var(--s2) var(--ta-pad) 0; background: var(--panel);
    }
    .search {
      display: flex; align-items: center; gap: var(--s2); height: var(--ta-ctl-h); padding: 0 var(--s3);
      border: 1px solid var(--line); border-radius: var(--ta-ctl-r); background: var(--inset); color: var(--ink-3);
      box-shadow: var(--neu-inset);
      transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .search:focus-within { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .search input { flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent; color: var(--ink); font: inherit; font-size: var(--t-small); }
    .search input::placeholder { color: var(--ink-3); }
    .found { flex: none; color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; white-space: nowrap; }
    .cols {
      display: grid; grid-template-columns: var(--rule-cols); gap: var(--rule-gap); padding: 0 var(--s2) 8px;
      border-bottom: 1px solid var(--line); color: var(--ink-3);
      font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em;
    }
    .cols .r { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; }
    .spin { animation: spin 900ms linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .warn { margin: 0; color: var(--warn); font-size: var(--t-small); }
    .link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .link { min-height: 32px; padding: 0; border: 0; background: none; color: var(--duty-hover); font: inherit; font-weight: 600; cursor: pointer; }
    .error { display: flex; align-items: center; gap: var(--s3); color: var(--danger); }
    .error p { flex: 1; margin: 0; color: var(--ink-2); }
    .sk-list { display: flex; flex-direction: column; gap: 6px; margin-top: var(--s4); }
    .sk-row { height: 42px; }
    code { font-family: var(--font-mono); font-size: 12.5px; overflow-wrap: anywhere; }
    @container rules (max-width: 640px) {
      .head { flex-direction: column; align-items: stretch; }
      .new { width: 100%; }
      .cols { display: none; }
      .bar { margin-bottom: calc(-1 * var(--s3)); padding-bottom: var(--s2); border-bottom: 1px solid var(--line-soft); }
    }
  `,
})
export class RulesComponent {
  /** Rules were edited and not yet applied to the stored tickets (owned by the Settings page). */
  readonly pending = model(false);

  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);

  protected readonly rulesLoad = signal<Load<Rule[]>>({ status: 'loading' });
  protected readonly hits = signal<Record<string, number> | null>(null);
  protected readonly hitsError = signal(false);
  protected readonly q = signal('');
  protected readonly kind = signal<KindFilter>('all');
  protected readonly source = signal<SourceFilter>('all');
  private readonly localEditor = signal<EditorState | null>(null);
  protected readonly pendingDelete = signal<Rule | null>(null);
  protected readonly asked = askedAbout(this.pendingDelete);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');
  protected readonly skeletonRows = SKELETON_ROWS;

  protected readonly rules = computed(() => {
    const l = this.rulesLoad();
    return l.status === 'ok' ? l.data : [];
  });
  protected readonly rulesError = computed(() => {
    const l = this.rulesLoad();
    return l.status === 'error' ? l.error : '';
  });
  protected readonly groups = computed(() => groupRules(this.rules(), this.hits(), { q: this.q(), kind: this.kind(), source: this.source() }));
  protected readonly counting = computed(() => !this.hits() && !this.hitsError());
  private readonly shownCount = computed(() => this.groups().reduce((n, g) => n + g.rules.length, 0));
  protected readonly shownText = computed(() => {
    const shown = this.shownCount();
    const total = this.rules().length;
    return shown === total ? `${fmtInt(total)} rules` : `${fmtInt(shown)} of ${fmtInt(total)}`;
  });
  protected readonly liveText = computed(() => {
    const shown = this.shownCount();
    const total = this.rules().length;
    const text = shown === total ? `${fmtInt(total)} rules` : `Showing ${fmtInt(shown)} of ${fmtInt(total)} rules`;
    return this.counting() ? `${text}, counting hits` : text;
  });
  /** Counts only once the rules are in: a 0 while loading would read as "no rules". */
  private readonly counter = computed(() => {
    const rs = this.rulesLoad().status === 'ok' ? this.rules() : null;
    return (keep: (r: Rule) => boolean): number | null => (rs ? count(rs, keep) : null);
  });
  protected readonly kindOptions = computed<SegmentOption[]>(() => {
    const n = this.counter();
    return [
      { value: 'all', label: 'All', count: n(() => true) },
      { value: 'topic', label: 'Topics', count: n((r) => r.kind === 'topic') },
      { value: 'app', label: 'Applications', count: n((r) => r.kind === 'app') },
    ];
  });
  protected readonly sourceOptions = computed<SegmentOption[]>(() => {
    const n = this.counter();
    return [
      { value: 'all', label: 'Any source' },
      { value: 'shipped', label: 'Shipped', count: n((r) => r.shipped) },
      { value: 'custom', label: 'Custom', count: n((r) => !r.shipped) },
    ];
  });

  /** `?new=1&label=&pattern=` (Explore's "Create rule", Data quality) opens a prefilled editor for managers. */
  private readonly urlEditor = computed<EditorState | null>(() => {
    const p = this.params();
    if (p?.get('new') !== '1' || !this.store.isManager()) return null;
    return { rule: null, prefill: { label: p.get('label') ?? '', pattern: p.get('pattern') ?? '' } };
  });
  protected readonly editor = computed(() => this.localEditor() ?? this.urlEditor());
  protected readonly editorTitle = computed(() => {
    const r = this.editor()?.rule;
    return r ? `Edit rule: ${r.label}` : 'New rule';
  });

  private readonly hits$ = new Subject<void>();

  constructor() {
    this.hits$
      .pipe(
        switchMap(() =>
          this.api.ruleHits(RULE_WINDOW_DAYS).pipe(
            map((h): Record<string, number> | null => h),
            catchError(() => of(null)),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((h) => {
        if (h) this.hits.set(h);
        this.hitsError.set(h === null);
      });
    this.loadRules();
    this.loadHits();
  }

  protected loadRules(): void {
    this.rulesLoad.set({ status: 'loading' });
    this.api.rules().subscribe({
      next: (data) => this.rulesLoad.set({ status: 'ok', data }),
      error: (e: unknown) => this.rulesLoad.set({ status: 'error', error: apiErrorMessage(e, 'Could not load the rules.') }),
    });
  }

  /** Hits follow the live rules, so they are recounted after every change (the old counts stay meanwhile). */
  protected loadHits(): void {
    this.hitsError.set(false);
    this.hits$.next();
  }

  protected onSearch(e: Event): void {
    this.q.set((e.target as HTMLInputElement).value);
  }

  protected setKind(v: string): void {
    this.kind.set(v === 'topic' || v === 'app' ? v : 'all');
  }

  protected setSource(v: string): void {
    this.source.set(v === 'shipped' || v === 'custom' ? v : 'all');
  }

  protected clearFilters(): void {
    this.q.set('');
    this.kind.set('all');
    this.source.set('all');
  }

  protected openEditor(rule: Rule | null): void {
    this.localEditor.set({ rule, prefill: null });
  }

  protected closeEditor(): void {
    this.localEditor.set(null);
    if (this.params()?.has('new')) {
      this.router.navigate([], { queryParams: { new: null, label: null, pattern: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  /** A saved rule replaces its old version (or joins the list); the page now has unapplied changes. */
  protected replace(saved: Rule): void {
    const list = this.rules();
    const next = list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved];
    this.rulesLoad.set({ status: 'ok', data: next });
    this.pending.set(true);
    this.loadHits();
  }

  /** Tickets were relabelled: recount hits and drop the shell's cached answers. */
  protected onApplied(): void {
    this.loadHits();
    refreshTicketData(this.store);
  }

  protected onSaved(saved: Rule): void {
    this.replace(saved);
    this.closeEditor();
  }

  protected cancelDelete(): void {
    this.pendingDelete.set(null);
    this.deleteError.set('');
  }

  protected deleteRule(): void {
    const r = this.pendingDelete();
    if (!r || this.deleting()) return;
    this.deleting.set(true);
    this.api.deleteRule(r.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.rulesLoad.set({ status: 'ok', data: this.rules().filter((x) => x.id !== r.id) });
        this.pending.set(true);
        this.loadHits();
        this.cancelDelete();
      },
      error: (e: unknown) => {
        this.deleting.set(false);
        this.deleteError.set(apiErrorMessage(e, 'Could not delete the rule.'));
      },
    });
  }
}
