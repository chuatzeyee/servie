import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCalendarClock, lucideCircleCheck, lucideRotateCw } from '@ng-icons/lucide';
import { Dashboard, Task } from '../../../core/models';
import { TaskDrawerComponent } from '../../tasks/task-drawer.component';
import { TaskService } from '../../tasks/task.service';
import { FigTextComponent } from '../fig-text.component';
import { HomePulseStore } from '../home-pulse.store';
import { attentionOf, isQuiet } from '../team-model';
import { fig, runs } from '../text-runs';

const ROWS = 5;

type RowTone = 'danger' | 'warn' | 'duty' | 'muted';

interface TeamRow {
  task: Task;
  word: string;
  tone: RowTone;
  due: string | null;
}

const KIND: Record<'blocked' | 'overdue' | 'support', { word: string; tone: RowTone }> = {
  blocked: { word: 'Blocked', tone: 'danger' },
  overdue: { word: 'Overdue', tone: 'warn' },
  support: { word: 'Needs support', tone: 'duty' },
};

/** Blocked, overdue and waiting on support first, then approvals coming due; each task once. */
function teamRows(d: Dashboard | null): TeamRow[] {
  const attention = attentionOf(d).map((a) => ({ task: a.task, ...KIND[a.kind], due: a.task.end_date }));
  const seen = new Set(attention.map((r) => r.task.id));
  const approvals = (d?.upcoming_approvals ?? [])
    .filter((t) => !seen.has(t.id))
    .map((t): TeamRow => ({ task: t, word: 'Approval due', tone: 'muted', due: t.approval_due }));
  return [...attention, ...approvals];
}

/** Team in one line while nothing needs anyone; otherwise one short list of what needs attention. */
@Component({
  selector: 'app-glance-team',
  standalone: true,
  imports: [DatePipe, RouterLink, NgIcon, FigTextComponent, TaskDrawerComponent],
  providers: [provideIcons({ lucideCalendarClock, lucideCircleCheck, lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="team" aria-labelledby="g-team-h">
      <div class="head">
        <h2 id="g-team-h">Team</h2>
        @if (store.showTasks()) {
          @if (store.team(); as d) {
            @if (quiet()) {
              <p class="line"><ng-icon name="lucideCircleCheck" size="18" aria-hidden="true" /><span>No open tasks, blockers or approvals due.</span></p>
            } @else if (!rows().length) {
              <p class="line"><ng-icon name="lucideCircleCheck" size="18" aria-hidden="true" /><span><app-fig-text [text]="openText()" /></span></p>
            }
          } @else if (store.teamError()) {
            <p class="line err"><span>{{ store.teamError() }}</span>
              <button type="button" class="retry" (click)="store.reloadTeam()"><ng-icon name="lucideRotateCw" size="14" aria-hidden="true" />Retry</button></p>
          } @else {
            <p class="line" aria-hidden="true"><i class="sk"></i></p>
          }
        }
        @if (store.nextHuddle(); as h) {
          <a class="huddle press" routerLink="/huddles">
            <ng-icon name="lucideCalendarClock" size="15" aria-hidden="true" />
            @if (h.status === 'live') {<span><b>Huddle live now</b> {{ h.title }}</span>}
            @else {<span><b>Next huddle</b> {{ h.scheduled_for | date: 'EEE d MMM' }}</span>}
          </a>
        }
        @if (store.showTasks()) {<a class="more" routerLink="/board">Open board</a>}
      </div>

      @if (rows().length) {
        <h3>Needs attention</h3>
        <div class="rows">
          @for (r of shown(); track r.task.id) {
            <button type="button" class="row" (click)="open(r.task)">
              <span class="word" [attr.data-tone]="r.tone">{{ r.word }}</span>
              <span class="title">{{ r.task.title }}</span>
              <span class="owner">{{ r.task.owner.full_name }}</span>
              <span class="due">{{ r.due ? (r.due | date: 'd MMM') : '' }}</span>
            </button>
          }
          @if (rows().length > limit && !all()) {
            <button type="button" class="all" (click)="all.set(true)">Show all <span class="n">{{ rows().length }}</span></button>
          }
        </div>
      }
    </section>

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved()" (deleted)="onSaved()" />
    }
  `,
  styles: `
    :host { display: block; min-width: 0; container: team / inline-size; }
    p, h2, h3 { margin: 0; }
    .team {
      display: flex; flex-direction: column; gap: var(--s2); padding: var(--s4) var(--g-pad, 24px);
      background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
      transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s3) var(--s4); min-height: 28px; }
    h2 { color: var(--ink); font-size: 15px; font-weight: 600; letter-spacing: -0.005em; line-height: 1.3; }
    .line { display: flex; align-items: center; gap: var(--s2); flex: 1; min-width: 0; color: var(--ink-2); font-size: 15px; line-height: 1.45; }
    .line ng-icon { flex: none; color: var(--ok); }
    .line.err { color: var(--ink-3); }
    .huddle {
      display: inline-flex; align-items: center; gap: var(--s1); min-height: 30px; padding: 4px 12px;
      border: 1px solid var(--line); border-radius: 999px; background: var(--raise); color: var(--ink-2); font-size: 13px;
      box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .huddle:active { box-shadow: var(--neu-pressed); transform: scale(0.97); }
    .huddle b { margin-right: 4px; color: var(--ink); font-weight: 600; }
    .huddle ng-icon { color: var(--duty); transition: transform var(--dur-2) var(--ease-key); }
    .more, .retry, .all {
      display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0; border: 0; background: none;
      color: var(--duty); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: color var(--dur-1) var(--ease-out);
    }
    .more { margin-left: auto; }
    h3 { margin-top: var(--s1); color: var(--ink-2); font-size: 13px; font-weight: 600; }
    .rows { display: flex; flex-direction: column; }
    .row {
      display: grid; grid-template-columns: 8.5em minmax(0, 1fr) auto 4.5em; align-items: center; gap: var(--s3);
      width: calc(100% + 2 * var(--s2)); min-height: 44px; margin: 0 calc(-1 * var(--s2)); padding: 0 var(--s2);
      border: 0; border-radius: var(--r1); background: none; color: var(--ink); font: inherit; font-size: 15px; text-align: left;
      cursor: pointer; transition: background-color var(--dur-1) var(--ease-out);
    }
    .row + .row { box-shadow: inset 0 1px 0 var(--line-soft); }
    .row:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .title { min-width: 0; padding: 10px 0; line-height: 1.35; }
    .word { font-size: 13px; font-weight: 600; }
    .word[data-tone='danger'] { color: var(--danger); }
    .word[data-tone='warn'] { color: var(--warn); }
    .word[data-tone='duty'] { color: var(--duty-hover); }
    .word[data-tone='muted'] { color: var(--ink-3); }
    .owner, .due { color: var(--ink-3); font-size: 13px; white-space: nowrap; }
    .due { text-align: right; }
    .all { align-self: flex-start; margin-top: var(--s1); }
    .n { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .sk { display: block; width: min(320px, 70%); height: 14px; border-radius: var(--r1); background: var(--raise); }
    @media (hover: hover) {
      .row:hover { background: var(--raise); }
      .more:hover, .retry:hover, .all:hover { color: var(--duty-hover); }
      .team:hover { border-color: var(--line-strong); box-shadow: var(--neu-raised-hover); }
      .huddle:hover { border-color: var(--line-strong); color: var(--ink); transform: translateY(-1px); }
      .huddle:hover ng-icon { transform: scale(1.1); }
      .huddle:active { transform: scale(0.97); }
    }
    @media (pointer: coarse) { .more, .retry, .all, .huddle { min-height: 44px; } }
    @media (prefers-reduced-motion: no-preference) {
      .team { animation: g-rise var(--dur-3) var(--ease-out) backwards; animation-delay: 360ms; }
      .sk { animation: g-pulse 1.4s ease-in-out infinite; }
      :host-context(.g-calm) .team { animation: g-fade 200ms ease-out backwards; }
    }
    @keyframes g-rise { from { opacity: 0; transform: translateY(8px); } }
    @keyframes g-fade { from { opacity: 0; } }
    @keyframes g-pulse { 50% { opacity: 0.5; } }
    @container team (max-width: 560px) {
      .team { --g-pad: 16px; padding: var(--s3) var(--g-pad); }
      .head h2 { flex: 1; }
      .head .line { order: 3; flex-basis: 100%; }
      .huddle { order: 4; }
      .row { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0; padding-top: 8px; padding-bottom: 8px; }
      .word { grid-column: 1; grid-row: 1; }
      .due { grid-column: 2; grid-row: 1; }
      .title { grid-column: 1 / -1; grid-row: 2; padding: 2px 0; }
      .owner { grid-column: 1 / -1; grid-row: 3; }
    }
  `,
})
export class GlanceTeamComponent {
  protected readonly store = inject(HomePulseStore);
  private readonly tasks = inject(TaskService);

  protected readonly limit = ROWS;
  protected readonly all = signal(false);
  protected readonly drawerOpen = signal(false);
  protected readonly selected = signal<Task | null>(null);
  private openSeq = 0;

  protected readonly quiet = computed(() => isQuiet(this.store.team()));
  protected readonly rows = computed(() => teamRows(this.store.team()));
  protected readonly shown = computed(() => (this.all() ? this.rows() : this.rows().slice(0, ROWS)));
  protected readonly openText = computed(() => {
    const open = Object.values(this.store.team()?.status_counts ?? {}).reduce((s, n) => s + (n || 0), 0);
    return runs(fig(open), open === 1 ? ' open task' : ' open tasks', ', nothing blocked, overdue or waiting on support.');
  });

  protected open(t: Task): void {
    // Home's tasks are the slim brief shape (no child collections): fetch the full task for the editor.
    const seq = ++this.openSeq;
    this.tasks.get(t.id).subscribe({
      next: (full) => {
        if (seq !== this.openSeq) return;
        this.selected.set(full);
        this.drawerOpen.set(true);
      },
      error: () => this.store.reloadTeam(),
    });
  }

  protected onSaved(): void {
    this.drawerOpen.set(false);
    this.store.reloadTeam();
  }
}
