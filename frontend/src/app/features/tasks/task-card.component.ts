import { Component, Input, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBan, lucideFlag } from '@ng-icons/lucide';
import { DatePipe } from '@angular/common';
import { Task } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';

@Component({
  selector: 'app-task-card',
  standalone: true,
  imports: [DatePipe, NgIcon],
  providers: [provideIcons({ lucideBan, lucideFlag })],
  template: `
    <div class="tcard" [class.urgent]="task.priority === 'urgent'">
      @if (task.category || task.raise_at_huddle) {
        <div class="tcard-top">
          @if (task.category) {
            <span class="cat" [attr.data-tone]="tone">{{ categoryName }}</span>
          }
          @if (task.raise_at_huddle) {
            <ng-icon class="flag" name="lucideFlag" size="14" title="Raised for huddle" aria-label="Raised for huddle" />
          }
        </div>
      }
      <div class="tcard-title">{{ task.title }}</div>
      @if (task.blocked_on) {
        <div class="blocked-on"><ng-icon name="lucideBan" size="13" aria-hidden="true" /> {{ task.blocked_on }}</div>
      }
      <div class="tcard-meta">
        <span class="who">{{ initials }}</span>
        @if (task.collaborators.length) {
          <span class="collab-n">+{{ task.collaborators.length }}</span>
        }
        @if (task.end_date) {
          <span class="due" [class.over]="overdue">{{ task.end_date | date: 'd MMM' }}</span>
        }
        @if (task.approval_due) {
          <span class="approval mono" title="{{ task.approval_needed }}">
            APPR {{ task.approval_due | date: 'd MMM' }}
          </span>
        }
      </div>
      @if (task.checklist.length) {
        <div class="progress">
          <div class="track"><div class="progress-bar" [style.width.%]="checklistPct"></div></div>
          <span class="progress-label mono" [attr.aria-label]="doneCount + ' of ' + task.checklist.length + ' steps done'">{{ doneCount }}/{{ task.checklist.length }}</span>
        </div>
      }
      @if (task.tags.length) {
        <div class="tcard-tags">
          @for (tag of task.tags.slice(0, 3); track tag) {
            <span class="tag">{{ tag }}</span>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .tcard {
        background: var(--raise);
        border: 1px solid var(--line);
        border-radius: var(--r2);
        padding: var(--s4);
        box-shadow: var(--neu-raised);
        cursor: pointer;
        transition:
          border-color var(--dur-1, 140ms) ease-out,
          box-shadow var(--dur-2, 240ms) var(--ease-out, ease-out),
          transform var(--dur-2, 240ms) var(--ease-out, ease-out);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      @media (hover: hover) {
        .tcard:hover {
          border-color: var(--ring);
          box-shadow: var(--neu-raised-hover);
          transform: translateY(-2px);
        }
        .tcard:hover .flag {
          transform: scale(1.1);
        }
      }
      .tcard:active {
        box-shadow: var(--neu-pressed);
        transform: none;
        transition-duration: 60ms;
      }
      .tcard.urgent {
        border-color: var(--danger);
      }
      .tcard-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .cat {
        font-size: 12.5px;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--ink-3);
      }
      .cat[data-tone='green'] {
        color: var(--green);
      }
      .cat[data-tone='amber'] {
        color: var(--amber);
      }
      .cat[data-tone='duty'] {
        color: var(--duty);
      }
      .flag {
        margin-left: auto;
        color: var(--duty);
        font-size: 18px;
        transition: transform var(--dur-2) var(--ease-key);
      }
      .tcard-title {
        font-size: 16.5px;
        font-weight: 500;
        line-height: 1.45;
      }
      .blocked-on {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 14px;
        color: var(--danger);
        background: var(--danger-tint);
        padding: 6px 10px;
        border-radius: var(--r1);
        line-height: 1.4;
      }
      .tcard-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px var(--s2);
        font-size: 13.5px;
        color: var(--ink-3);
      }
      .who {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: var(--duty-tint);
        color: var(--duty);
        font-size: 12px;
        font-weight: 700;
      }
      .collab-n {
        color: var(--ink-4);
      }
      .due,
      .approval {
        white-space: nowrap;
      }
      .due.over {
        color: var(--danger);
        font-weight: 600;
      }
      .approval {
        font-size: 12px;
        color: var(--warn);
        border: 1px solid currentColor;
        padding: 2px 6px;
        border-radius: 4px;
        letter-spacing: 0.05em;
      }
      .tcard-tags {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .progress {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .track {
        flex: 1;
        height: 6px;
        background: var(--well);
        box-shadow: var(--neu-inset);
        border-radius: 999px;
        overflow: hidden;
      }
      .progress-bar {
        height: 100%;
        border-radius: 999px;
        background: var(--volt);
        transition: width 400ms var(--ease-out, ease-out);
      }
      .progress-label {
        font-size: 12px;
        color: var(--ink-3);
      }
      .tag {
        font-size: 12.5px;
        padding: 2px 10px;
        border-radius: 999px;
        background: var(--well);
        border: 1px solid var(--line);
        color: var(--ink-3);
      }
      /* phone: a compact card (about 120px): category, title, one meta row, a thin progress bar */
      @media (max-width: 600px) {
        .tcard {
          padding: var(--s3);
          gap: 6px;
        }
        .tcard-title {
          font-size: 15.5px;
          line-height: 1.4;
        }
        .tcard-tags,
        .progress-label {
          display: none;
        }
        .track {
          height: 3px;
        }
        .who {
          width: 26px;
          height: 26px;
        }
      }
    `,
  ],
})
export class TaskCardComponent {
  private readonly ref = inject(ReferenceService);
  private readonly org = inject(OrgProfileService);

  @Input({ required: true }) task!: Task;

  /** A space that keeps the line's height until the name is known. */
  get categoryName(): string {
    return this.ref.categoryName(this.task.category) || '\u00a0';
  }

  get tone(): string | null {
    return this.org.words().category_tones[this.task.category] ?? null;
  }

  get initials(): string {
    return this.task.owner.full_name
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  get doneCount(): number {
    return this.task.checklist.filter((c) => c.done).length;
  }

  get checklistPct(): number {
    return this.task.checklist.length
      ? Math.round((100 * this.doneCount) / this.task.checklist.length)
      : 0;
  }

  get overdue(): boolean {
    return (
      !!this.task.end_date &&
      this.task.status !== 'done' &&
      new Date(this.task.end_date) < new Date(new Date().toDateString())
    );
  }
}
