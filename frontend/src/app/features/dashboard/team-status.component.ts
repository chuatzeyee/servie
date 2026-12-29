import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dashboard, Task } from '../../core/models';
import { OrgProfileService, midSentence } from '../../core/org-profile.service';
import { TaskDrawerComponent } from '../tasks/task-drawer.component';
import { TaskService } from '../tasks/task.service';
import { FigTextComponent } from './fig-text.component';
import { HomePulseStore } from './home-pulse.store';
import { isQuiet, teamItems, teamSummary } from './team-model';
import { Run, fig, runs } from './text-runs';

/** '5 assets, no storage devices on loan.' with the counts as figures. */
function holdingsOf(d: Dashboard, item: string): Run[] {
  const loans = d.open_storage_loans;
  return runs(fig(d.asset_count), ` ${d.asset_count === 1 ? 'asset' : 'assets'}, `, loans ? fig(loans) : 'no', ` ${midSentence(item)}${loans === 1 ? '' : 's'} on loan.`);
}

/**
 * Home's Team line: one calm sentence when nothing is open; otherwise a summary sentence and up to four
 * items (blocked, overdue, waiting on support, approvals due) with their owners' full names.
 * Items open the task drawer; the next huddle and the board are one link each.
 */
@Component({
  selector: 'app-team-status',
  standalone: true,
  imports: [DatePipe, RouterLink, FigTextComponent, TaskDrawerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="team" aria-labelledby="ed-team-h">
      <h2 id="ed-team-h" class="sec-h">Team</h2>
      @if (store.team()) {
        @if (!store.showTasks()) {
          @if (store.showInventory()) {<p class="meta"><app-fig-text [text]="holdings()" /></p>}
        } @else if (quiet()) {
          <p class="line">No open tasks, blockers or approval deadlines.</p>
          @if (store.showInventory()) {<p class="meta"><app-fig-text [text]="holdings()" /></p>}
        } @else {
          <p class="line"><app-fig-text [text]="summary()" /></p>
          @if (items().length) {
            <ul class="items">
              @for (i of items(); track i.task.id) {
                <li>
                  <button type="button" class="item press" (click)="open(i.task)">
                    <span class="title">{{ i.task.title }}</span>
                    <span class="status" [attr.data-tone]="i.tone">{{ i.status }}</span>
                    <span class="owner">{{ i.task.owner.full_name }}</span>
                  </button>
                </li>
              }
            </ul>
          }
        }
      } @else if (store.teamError()) {
        <p class="line">{{ store.teamError() }}</p>
        <button type="button" class="sec-link retry press" (click)="store.reloadTeam()">Retry</button>
      } @else if (store.showTasks() || store.showInventory()) {
        <span class="sk" aria-hidden="true"></span>
      }
      @if (store.nextHuddle(); as h) {
        <a class="meta huddle" routerLink="/huddles">
          @if (h.status === 'live') {Huddle live now: {{ h.title }}} @else {Next huddle {{ h.scheduled_for | date: 'EEEE d MMM' }}.}
        </a>
      }
      @if (store.showTasks()) {<a class="sec-link press" routerLink="/board">Open board</a>}
    </section>

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved()" (deleted)="onSaved()" />
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    p, h2, ul { margin: 0; }
    .team { display: flex; flex-direction: column; align-items: flex-start; }
    .sec-h { color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.3; letter-spacing: -0.005em; }
    .line { margin-top: var(--s2); color: var(--ink); font-size: var(--t-body); line-height: 1.5; }
    .meta { margin-top: 2px; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .huddle { margin-top: var(--s1); transition: color var(--dur-1) var(--ease-out); }
    .items { align-self: stretch; display: flex; flex-direction: column; margin: var(--s2) calc(-1 * var(--s2)) 0; padding: 0; list-style: none; }
    .item {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "title status" "owner owner";
      align-items: baseline; column-gap: var(--s3); width: 100%; padding: var(--s2); border: 0; border-radius: var(--r1);
      background: none; color: var(--ink); font: inherit; font-size: var(--t-body); line-height: 1.45; text-align: left; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .title { grid-area: title; min-width: 0; }
    .status { grid-area: status; color: var(--ink-3); white-space: nowrap; }
    .status[data-tone='danger'] { color: var(--danger); }
    .status[data-tone='warn'] { color: var(--warn); }
    .owner { grid-area: owner; color: var(--ink-3); font-size: var(--t-small); }
    .sec-link {
      display: inline-flex; align-items: center; min-height: 36px; margin-top: var(--s2); padding: 0; border: 0; background: none;
      color: var(--duty); font: inherit; font-size: var(--t-body); cursor: pointer; transition: color var(--dur-1) var(--ease-out);
    }
    .retry { margin-top: 0; }
    .sk { display: block; width: min(420px, 100%); height: 22px; margin-top: var(--s2); border-radius: var(--r1); background: var(--raise); }
    @media (hover: hover) {
      .item:hover { background: var(--raise); }
      .huddle:hover { color: var(--ink); }
      .sec-link:hover { color: var(--duty-hover); }
    }
    @media (pointer: coarse) {
      .item { padding-block: 12px; }
      .sec-link, .huddle { min-height: 44px; display: inline-flex; align-items: center; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .sk { animation: sk-pulse 1.4s ease-in-out infinite; }
    }
    @keyframes sk-pulse { 50% { opacity: 0.5; } }
  `,
})
export class TeamStatusComponent {
  protected readonly store = inject(HomePulseStore);
  private readonly tasks = inject(TaskService);
  private readonly org = inject(OrgProfileService);

  protected readonly drawerOpen = signal(false);
  protected readonly selected = signal<Task | null>(null);
  private openSeq = 0;

  protected readonly quiet = computed(() => isQuiet(this.store.team()));
  protected readonly summary = computed(() => teamSummary(this.store.team()));
  protected readonly holdings = computed(() => {
    const d = this.store.team();
    return d ? holdingsOf(d, this.org.words().storage_item) : [];
  });
  protected readonly items = computed(() => teamItems(this.store.team()));

  protected open(t: Task): void {
    // Home's tasks are the slim TaskBrief shape (no child collections): fetch the full task for the editor.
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
