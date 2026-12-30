import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideChevronLeft, lucideChevronRight, lucideRefreshCw, lucideWandSparkles } from '@ng-icons/lucide';
import { Observable, catchError, combineLatest, map, of, startWith, switchMap } from 'rxjs';
import { OrgProfileService } from '../../../core/org-profile.service';
import { apiErrorMessage, TicketsApi } from '../data/tickets-api';
import { Explain, TicketRow } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { DrawerComponent } from '../ui/drawer.component';
import { ExplainLine, explainLines, formatDuration, formatStamp, suggestPattern } from './explore-format';
import { NOT_SET } from './ticket-table.component';

type ExplainState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; lines: ExplainLine[] }
  | { status: 'error'; message: string };

interface Field {
  label: string;
  value: string;
  mono?: boolean;
  blank: boolean;
}

/** Where the open ticket sits in the list on screen. */
export interface DrawerPosition {
  index: number;
  count: number;
}

const DATASET_LABEL: Record<TicketRow['dataset'], string> = { incident: 'Incident', interaction: 'Walk-up' };
function fieldsOf(r: TicketRow): Field[] {
  const text = (v: string): string => v.trim() || NOT_SET;
  const fields: Omit<Field, 'blank'>[] = [
    { label: 'Opened', value: formatStamp(r.opened), mono: true },
    { label: 'Resolved', value: formatStamp(r.resolved_at), mono: true },
    { label: 'Closed', value: formatStamp(r.closed_at), mono: true },
    { label: 'Time to resolve', value: formatDuration(r.resolution_hours), mono: true },
    { label: 'Caller', value: text(r.caller) },
    { label: 'Department', value: text(r.department) },
    { label: 'Team', value: text(r.team) },
    { label: 'Assignment group', value: text(r.assignment_group) },
    { label: 'Assigned to', value: text(r.assigned_to) },
    { label: 'Location', value: text(r.location) },
    { label: 'Incident type', value: text(r.incident_type) },
    { label: 'Category', value: text([r.category, r.subcategory].filter((x) => x.trim()).join(' / ')) },
    { label: 'Family', value: text(r.family) },
    { label: 'Application', value: text(r.application) },
  ];
  return fields.map((f) => {
    const blank = f.value === NOT_SET || f.value === '-';
    return { ...f, value: blank ? NOT_SET : f.value, blank };
  });
}

/** Everything about one ticket, how it was classified, and (managers) a shortcut to a new rule. */
@Component({
  selector: 'app-explore-ticket-drawer',
  standalone: true,
  imports: [DrawerComponent, NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideChevronLeft, lucideChevronRight, lucideRefreshCw, lucideWandSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tk-drawer [open]="row() !== null" [title]="row()?.number ?? ''" [width]="600" (closed)="closed.emit()">
      @if (row(); as r) {
        <div class="ticket">
          <div class="top">
            <p class="meta">{{ datasetLabel(r) }}, opened {{ opened() }}</p>
            @if (position(); as pos) {
              <div class="walk" role="group" aria-label="Tickets on this page">
                <span class="pos">{{ pos.index + 1 }} of {{ pos.count }}</span>
                <button type="button" class="step" aria-label="Previous ticket (K)" [disabled]="pos.index === 0" (click)="step.emit(-1)">
                  <ng-icon name="lucideChevronLeft" size="16" /></button>
                <button type="button" class="step" aria-label="Next ticket (J)" [disabled]="pos.index >= pos.count - 1" (click)="step.emit(1)">
                  <ng-icon name="lucideChevronRight" size="16" /></button>
              </div>
            }
          </div>
          <h3 class="topic">{{ r.topic }}</h3>
          <ul class="tags" aria-label="Labels">
            <li class="kind" [class.issue]="r.kind === 'Issue'">{{ r.kind }}</li>
            @if (r.state) {<li>{{ r.state }}</li>}
            @if (r.priority) {<li>{{ r.priority }}</li>}
            @if (r.resolution_hours !== null) {<li class="mono">Resolved in {{ resolve() }}</li>}
          </ul>

          <section class="why" aria-labelledby="why-h">
            <h4 id="why-h">How this was classified</h4>
            <div aria-live="polite">
              @switch (explain().status) {
                @case ('loading') {<p class="quiet">Checking the rules...</p>}
                @case ('error') {
                  <p class="quiet">{{ errorText() }}
                    <button type="button" class="link" (click)="retryExplain()"><ng-icon name="lucideRefreshCw" size="13" /> Retry</button></p>
                }
                @case ('ok') {
                  @if (labelSource() !== 'rule') {
                    <p class="override">Labels on this ticket were {{ labelSource() === 'ai' ? 'set by AI' : 'set manually' }}, so rules no longer change them.</p>
                  }
                  <dl class="lines">
                    @for (l of lines(); track l.field) {
                      <div>
                        <dt>{{ l.field }}</dt>
                        <dd><span class="val">{{ l.value }}</span> <span class="how">{{ l.how }}</span>
                          @if (l.pattern) {<code>{{ l.pattern }}</code>}
                          @if (l.note) {<span class="how">({{ l.note }})</span>}</dd>
                      </div>
                    }
                  </dl>
                }
              }
            </div>
            @if (store.isManager()) {
              <div class="rule">
                <button type="button" class="btn rule-btn" (click)="createRule(r)">
                  <ng-icon name="lucideWandSparkles" size="16" /> Create rule from this ticket
                </button>
                <p class="quiet">Opens the rule editor, filled in from this ticket, with the topic “{{ r.topic }}”.</p>
              </div>
            }
          </section>

          <section aria-labelledby="desc-h">
            <h4 id="desc-h">Description</h4>
            <p class="desc">{{ r.description || 'No description was recorded.' }}</p>
          </section>

          <section aria-labelledby="fields-h">
            <h4 id="fields-h">Details</h4>
            <dl class="fields">
              @for (f of shownFields(); track f.label) {
                <div [class.blank]="f.blank"><dt>{{ f.label }}</dt><dd [class.mono]="f.mono && !f.blank">{{ f.value }}</dd></div>
              }
            </dl>
            @if (emptyCount()) {
              <button type="button" class="more" [attr.aria-expanded]="showEmpty()" (click)="showEmpty.set(!showEmpty())">
                <ng-icon name="lucideChevronDown" size="15" [class.up]="showEmpty()" />
                {{ showEmpty() ? 'Hide empty fields' : 'Show ' + emptyCount() + ' empty ' + (emptyCount() === 1 ? 'field' : 'fields') }}
              </button>
            }
          </section>
        </div>
      }
    </tk-drawer>
  `,
  styles: `
    .ticket { display: flex; flex-direction: column; gap: var(--s4); }
    .meta { margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .topic { margin-top: -12px; font-size: 22px; font-weight: 650; letter-spacing: -0.01em; color: var(--ink); overflow-wrap: anywhere; }
    .tags { display: flex; flex-wrap: wrap; gap: var(--s1); margin: -6px 0 0; padding: 0; list-style: none; }
    .tags li {
      display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border: 1px solid var(--line);
      border-radius: 999px; color: var(--ink-2); font-size: var(--t-small);
    }
    .kind::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--c-enquiry); }
    .kind.issue::before { background: var(--c-issue); }
    h4 { margin-bottom: var(--s1); font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
    .desc {
      margin: 0; padding: var(--s3); border-radius: var(--r2); background: var(--well); box-shadow: var(--neu-inset);
      color: var(--ink); font-size: var(--t-body); line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s2); }
    .walk { display: inline-flex; align-items: center; gap: 4px; }
    .pos { margin-right: 4px; color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; font-variant-numeric: tabular-nums; }
    .step {
      display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0;
      border: 1px solid var(--line); border-radius: 999px; background: transparent; color: var(--ink-2); cursor: pointer;
      box-shadow: var(--neu-key);
      transition: background var(--dur-1, 140ms) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1, 140ms) var(--ease-out);
    }
    .step ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .step:active:not(:disabled) { transform: scale(0.94); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .step:disabled { opacity: 0.35; cursor: default; box-shadow: none; }
    .step:focus-visible, .more:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* label and value on one line: compact, scannable, no wall of stacked pairs */
    .fields { display: grid; margin: 0; border-top: 1px solid var(--line-soft); }
    .fields > div { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: var(--s3); padding: 9px 0; border-bottom: 1px solid var(--line-soft); }
    dt { color: var(--ink-3); font-size: var(--t-small); }
    dd { margin: 0; color: var(--ink); font-size: var(--t-small); overflow-wrap: anywhere; }
    .blank dd { color: var(--ink-3); }
    .more {
      display: inline-flex; align-items: center; gap: 6px; margin-top: var(--s2); padding: 6px 0; border: 0; background: none;
      color: var(--duty-hover); font: inherit; font-size: var(--t-small); font-weight: 600; cursor: pointer;
    }
    .more ng-icon { transition: transform var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .more ng-icon.up { transform: rotate(180deg); }
    .mono, code { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    .why { padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r2); }
    .lines { display: grid; gap: var(--s2); margin: 0; }
    .lines > div { display: grid; grid-template-columns: 96px 1fr; gap: var(--s2); align-items: baseline; }
    .lines dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin: 0; }
    .val { color: var(--ink); font-weight: 600; }
    .how { color: var(--ink-2); }
    code { padding: 1px 6px; border-radius: 5px; background: var(--well); color: var(--duty-hover); font-size: 12.5px; overflow-wrap: anywhere; }
    .override { margin: 0 0 var(--s2); color: var(--warn); font-size: var(--t-small); }
    .quiet { margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .rule {
      display: flex; flex-direction: column; align-items: flex-start; gap: var(--s1);
      margin-top: var(--s3); padding-top: var(--s3); border-top: 1px solid var(--line);
    }
    .rule-btn { font-size: var(--t-small); }
    .link {
      display: inline-flex; align-items: center; gap: 4px; margin-left: 6px; padding: 0; border: 0; background: transparent;
      color: var(--duty-hover); font: inherit; font-weight: 600; cursor: pointer;
    }
    .link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (hover: hover) {
      .step:hover:not(:disabled) { color: var(--ink); background: var(--raise); transform: translateY(-1px); }
      .step:active:hover:not(:disabled) { transform: scale(0.94); }
      .step:first-of-type:hover:not(:disabled) ng-icon { transform: translateX(-2px); }
      .step:last-of-type:hover:not(:disabled) ng-icon { transform: translateX(2px); }
      .more:hover ng-icon:not(.up) { transform: translateY(1px); }
    }
    @media (pointer: coarse) { .step { width: 44px; height: 44px; } }
    @media (max-width: 600px) { .topic { font-size: 19px; } .lines > div { grid-template-columns: 1fr; gap: 2px; } }
  `,
})
export class TicketDrawerComponent {
  private readonly org = inject(OrgProfileService);
  readonly row = input<TicketRow | null>(null);
  /** The open ticket's place in the list; null hides previous/next. */
  readonly position = input<DrawerPosition | null>(null);
  readonly closed = output<void>();
  readonly step = output<-1 | 1>();

  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  private readonly router = inject(Router);
  /** Blank details fold away behind one toggle (reset for each ticket). */
  protected readonly showEmpty = signal(false);

  private readonly attempt = signal(0);
  /** Provenance for the open ticket; switchMap drops answers for a ticket that is no longer open. */
  protected readonly explain = toSignal(
    combineLatest([toObservable(computed(() => this.row()?.id ?? null)), toObservable(this.attempt)]).pipe(
      switchMap(([id]) => (id === null ? of<ExplainState>({ status: 'idle' }) : this.load(id))),
    ),
    { initialValue: { status: 'idle' } as ExplainState },
  );
  protected readonly lines = computed(() => {
    const s = this.explain();
    return s.status === 'ok' ? s.lines : [];
  });
  protected readonly labelSource = computed(() => this.row()?.label_source ?? 'rule');
  protected readonly errorText = computed(() => {
    const s = this.explain();
    return s.status === 'error' ? s.message : '';
  });

  protected readonly fields = computed(() => {
    const r = this.row();
    return r ? fieldsOf(r) : [];
  });
  protected readonly emptyCount = computed(() => this.fields().filter((f) => f.blank).length);
  protected readonly shownFields = computed(() => this.fields().filter((f) => this.showEmpty() || !f.blank));
  private readonly resetFold = effect(() => {
    this.row();
    untracked(() => this.showEmpty.set(false));
  }, { allowSignalWrites: true });
  protected readonly opened = computed(() => formatStamp(this.row()?.opened ?? null));
  protected readonly resolve = computed(() => formatDuration(this.row()?.resolution_hours ?? null));
  protected readonly suggestion = computed(() => suggestPattern(this.row()?.description ?? ''));

  protected datasetLabel(r: TicketRow): string {
    return DATASET_LABEL[r.dataset] ?? 'Ticket';
  }

  protected retryExplain(): void {
    this.attempt.update((n) => n + 1);
  }

  /** Settings, Rules opens its editor prefilled from these params; the shared params keep the period. */
  protected createRule(r: TicketRow): void {
    const queryParams = {
      ...this.store.sharedParams(),
      section: 'rules',
      new: 1,
      label: r.topic,
      pattern: this.suggestion(),
    };
    this.router.navigate(['/tickets/settings'], { queryParams });
  }

  private load(id: number): Observable<ExplainState> {
    return this.api.explain(id).pipe(
      map((e: Explain): ExplainState => ({ status: 'ok', lines: explainLines(e, this.org.words()) })),
      catchError((e: unknown) =>
        of<ExplainState>({ status: 'error', message: apiErrorMessage(e, 'Could not load how this ticket was classified.') }),
      ),
      startWith<ExplainState>({ status: 'loading' }),
    );
  }
}
