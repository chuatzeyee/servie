import { Component, OnChanges, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { Comment, Task } from '../../core/models';
import { TaskService } from './task.service';
import { TASK_SECTION_STYLES } from './task-section.styles';

/**
 * Task drawer section: the comment thread. Posting refreshes only this thread,
 * so unsaved edits elsewhere in the drawer are kept.
 */
@Component({
  selector: 'app-task-discussion',
  standalone: true,
  imports: [FormsModule, DatePipe],
  template: `
    <section class="sect">
      <h3 class="sect-title">Discussion</h3>
      @for (c of comments(); track c.id) {
        <div class="comment enter-fade">
          <span class="comment-avatar mono" aria-hidden="true">{{ initials(c.author.full_name) }}</span>
          <div class="comment-body">
            <div class="comment-meta">
              <span class="comment-who">{{ c.author.full_name }}</span>
              <span class="comment-when">{{ c.created_at | date: 'd MMM, HH:mm' }}</span>
            </div>
            <p>{{ c.body }}</p>
          </div>
        </div>
      } @empty {
        <p class="empty-note">No comments yet.</p>
      }
      <div class="comment-new">
        <input
          class="input"
          [(ngModel)]="draft"
          aria-label="Comment"
          placeholder="Write a comment"
          enterkeyhint="send"
          (keydown.enter)="post()"
        />
        <button class="btn" (click)="post()" [disabled]="busy() || !draft.trim()">Post</button>
      </div>
    </section>
  `,
  styles: [
    TASK_SECTION_STYLES,
    `
      .comment { display: flex; gap: var(--s3); padding: var(--s3) 0; }
      .comment-avatar {
        display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; flex-shrink: 0;
        border-radius: 50%; background: var(--raise); color: var(--ink-2); font-size: 12px; font-weight: 600;
      }
      .comment-body { flex: 1; min-width: 0; }
      .comment-meta { display: flex; align-items: baseline; gap: var(--s2); }
      .comment-who { font-weight: 600; font-size: 14px; }
      .comment-when { color: var(--ink-3); font-size: 12px; }
      .comment p { margin: 4px 0 0; font-size: 14.5px; color: var(--ink-2); overflow-wrap: anywhere; }
      .comment-new { display: flex; gap: var(--s2); margin-top: var(--s2); }
      .comment-new .input { flex: 1; min-width: 0; }
    `,
  ],
})
export class TaskDiscussionComponent implements OnChanges {
  private taskService = inject(TaskService);

  task = input.required<Task>();
  /** User-facing message when posting fails. */
  failed = output<string>();

  comments = signal<Comment[]>([]);
  busy = signal(false);
  draft = '';

  ngOnChanges(): void {
    this.comments.set(this.task().comments);
  }

  initials(name: string): string {
    return name
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  async post(): Promise<void> {
    const body = this.draft.trim();
    if (!body || this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      await firstValueFrom(this.taskService.addComment(this.task().id, body));
      this.draft = '';
      const fresh = await firstValueFrom(this.taskService.get(this.task().id));
      this.comments.set(fresh.comments);
    } catch {
      this.failed.emit('Could not post the comment. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
