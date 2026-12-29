import { DatePipe } from '@angular/common';
import { Component } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBan, lucideCalendar, lucideFlag, lucideListChecks, lucideStamp, lucideTag } from '@ng-icons/lucide';
import { TaskCardComponent } from '../tasks/task-card.component';

type StateKind = 'blocked' | 'approval' | 'steps' | 'starts';

/**
 * A task on the board. Every card has the same four parts in the same places, each of a fixed height, so that cards
 * line up beside and under each other: category and flags, two lines of title, one line of state, people and date.
 * What does not fit, the names of the tags among it, is in the tooltips and in the task's drawer.
 */
@Component({
  selector: 'app-board-card',
  standalone: true,
  imports: [DatePipe, NgIcon],
  providers: [provideIcons({ lucideBan, lucideCalendar, lucideFlag, lucideListChecks, lucideStamp, lucideTag })],
  template: `
    <div class="tcard" [class.urgent]="task.priority === 'urgent'">
      <div class="top">
        <span class="cat" [attr.data-tone]="tone" [title]="categoryName">{{ task.category ? categoryName : 'No category' }}</span>
        @if (task.priority === 'urgent') {<span class="hot">Urgent</span>}
        @if (task.raise_at_huddle) {<ng-icon class="flag" name="lucideFlag" size="14" title="Raised for huddle" aria-label="Raised for huddle" />}
      </div>
      <div class="title" [title]="task.title">{{ task.title }}</div>
      <div class="state" [attr.data-kind]="state">
        @switch (state) {
          @case ('blocked') {
            <ng-icon name="lucideBan" size="14" aria-hidden="true" />
            <span class="text" [title]="task.blocked_on">{{ task.blocked_on || 'No reason given' }}</span>
          }
          @case ('approval') {
            <ng-icon name="lucideStamp" size="14" aria-hidden="true" />
            <span class="text" [title]="task.approval_needed">Approval by {{ task.approval_due | date: 'd MMM' }}</span>
          }
          @case ('steps') {
            <ng-icon name="lucideListChecks" size="14" aria-hidden="true" />
            <span class="track" aria-hidden="true"><span [style.width.%]="checklistPct"></span></span>
            <span class="n" [attr.aria-label]="doneCount + ' of ' + task.checklist.length + ' steps done'">{{ doneCount }}/{{ task.checklist.length }}</span>
          }
          @case ('starts') {
            <ng-icon name="lucideCalendar" size="14" aria-hidden="true" />
            <span class="text">Starts {{ task.start_date | date: 'd MMM' }}</span>
          }
        }
      </div>
      <div class="foot">
        <span class="who" [title]="people">{{ initials }}</span>
        @if (task.collaborators.length) {<span class="more" [title]="people">+{{ task.collaborators.length }}</span>}
        @if (task.end_date) {<span class="due" [class.over]="overdue">{{ task.end_date | date: 'd MMM' }}</span>}
        @if (task.tags.length) {
          <span class="tags" role="img" [title]="task.tags.join(', ')" [attr.aria-label]="'Tags: ' + task.tags.join(', ')"><ng-icon name="lucideTag" size="13" aria-hidden="true" />{{ task.tags.length }}</span>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .tcard {
      display: grid; grid-template-rows: 20px 44px 20px 28px; gap: 8px; padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r2);
      background: var(--raise); box-shadow: var(--neu-raised); cursor: pointer;
      transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out);
    }
    .tcard:active { transform: none; box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .tcard.urgent { border-color: var(--danger); }
    .top, .state, .foot { display: flex; align-items: center; gap: var(--s1); min-width: 0; }
    ng-icon { flex: none; }
    .cat, .text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cat { flex: 1 1 auto; color: var(--ink-3); font-size: 13px; font-weight: 600; }
    .cat[data-tone='green'] { color: var(--green); }
    .cat[data-tone='amber'] { color: var(--amber); }
    .cat[data-tone='duty'] { color: var(--duty); }
    .hot { flex: none; color: var(--danger); font-size: 12.5px; font-weight: 600; }
    .flag { color: var(--duty); }
    .title { display: -webkit-box; overflow: hidden; color: var(--ink); font-size: 15.5px; font-weight: 500; line-height: 22px; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
    .state { color: var(--ink-3); font-size: 13.5px; }
    .state[data-kind='blocked'] { color: var(--danger); }
    .state[data-kind='approval'] { color: var(--warn); }
    .track { flex: 1 1 auto; height: 6px; border-radius: 999px; background: var(--well); box-shadow: var(--neu-inset); overflow: hidden; }
    .track > span { display: block; height: 100%; border-radius: inherit; background: var(--duty-fill); }
    .n, .due, .more { flex: none; font-variant-numeric: tabular-nums; }
    .foot { gap: var(--s2); color: var(--ink-3); font-size: 13.5px; }
    .who { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--duty-tint); color: var(--duty); font-size: 11.5px; font-weight: 700; }
    .more { margin-left: -4px; }
    .due.over { color: var(--danger); font-weight: 600; }
    .tags { flex: none; display: inline-flex; align-items: center; gap: 5px; margin-left: auto; font-size: 13px; }
    @media (hover: hover) { .tcard:hover { border-color: var(--ring); box-shadow: var(--neu-raised-hover); transform: translateY(-2px); } }
    /* the whole width of a phone: the title mostly takes one line, and still has room for two */
    @media (max-width: 600px) { .tcard { gap: 6px; } }
  `,
})
export class BoardCardComponent extends TaskCardComponent {
  /** The one thing worth saying about where the task stands, the most pressing first. */
  get state(): StateKind | null {
    const t = this.task;
    if (t.status !== 'done') {
      if (t.blocked_on || t.status === 'blocked') return 'blocked';
      if (t.approval_due) return 'approval';
    }
    if (t.checklist.length) return 'steps';
    return t.status === 'backlog' && t.start_date ? 'starts' : null;
  }

  get people(): string {
    return [this.task.owner, ...this.task.collaborators].map((u) => u.full_name).join(', ');
  }
}
