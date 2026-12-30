import { Component, OnChanges, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { Task, User } from '../../core/models';
import { TaskService } from './task.service';
import { TASK_SECTION_STYLES } from './task-section.styles';

interface Deps {
  blocked_by: { id: number; depends_on: Task }[];
  blocks: { id: number; task: Task }[];
}

interface Activity {
  id: number;
  action: string;
  actor: User | null;
  detail: string;
  at: string;
}

/** Task drawer sections for an existing task: dependencies and the activity log. */
@Component({
  selector: 'app-task-links',
  standalone: true,
  imports: [FormsModule, DatePipe, NgIcon],
  providers: [provideIcons({ lucideX })],
  template: `
    <section class="sect">
      <h3 class="sect-title">Dependencies</h3>
      <div>
        <label class="field">Blocked by</label>
        @for (d of deps().blocked_by; track d.id) {
          <div class="dep-row">
            <span class="dep-state" [attr.data-s]="d.depends_on.status"></span>
            <span class="dep-title">{{ d.depends_on.title }}</span>
            <button class="icon-btn btn-ghost rm" (click)="removeDep(d.id)" aria-label="Remove link"><ng-icon name="lucideX" size="16" aria-hidden="true" /></button>
          </div>
        } @empty {
          <p class="empty-note">This task isn't waiting for another one.</p>
        }
        <div class="dep-add">
          <select class="input" [(ngModel)]="pickDepId" aria-label="Blocking task">
            <option [ngValue]="null">Add a blocking task</option>
            @for (t of candidates(); track t.id) {
              <option [ngValue]="t.id">{{ t.title }}</option>
            }
          </select>
          <button class="btn" (click)="addDep()" [disabled]="!pickDepId">Link</button>
        </div>
      </div>
      @if (deps().blocks.length) {
        <div>
          <label class="field">Blocks</label>
          @for (d of deps().blocks; track d.id) {
            <div class="dep-row">
              <span class="dep-state" [attr.data-s]="d.task.status"></span>
              <span class="dep-title">{{ d.task.title }}</span>
            </div>
          }
        </div>
      }
    </section>

    <section class="sect">
      <h3 class="sect-title">Activity</h3>
      @for (a of activity().slice(0, visible()); track a.id) {
        <div class="act-row">
          <span class="act-action mono">{{ a.action.replaceAll('_', ' ') }}</span>
          <span class="act-who">{{ a.actor?.full_name || 'System' }}</span>
          <span class="act-when mono">{{ a.at | date: 'd MMM, HH:mm' }}</span>
        </div>
      } @empty {
        <p class="empty-note">No activity yet.</p>
      }
      @if (activity().length > visible()) {
        <button class="btn btn-ghost add" (click)="visible.set(visible() + 10)">Show more</button>
      }
    </section>
  `,
  styles: [
    TASK_SECTION_STYLES,
    `
      :host { display: flex; flex-direction: column; gap: var(--s6); }
      .dep-row { display: flex; align-items: center; gap: var(--s2); padding: var(--s2) var(--s1); border-bottom: 1px solid var(--line-soft); font-size: 14.5px; }
      .dep-state { width: 9px; height: 9px; border-radius: 50%; background: var(--ink-4); flex-shrink: 0; }
      .dep-state[data-s='done'] { background: var(--ok); }
      .dep-state[data-s='blocked'] { background: var(--danger); }
      .dep-state[data-s='in_progress'] { background: var(--warn); }
      .dep-title { flex: 1; min-width: 0; }
      .dep-add { display: flex; gap: var(--s2); margin-top: var(--s2); }
      .dep-add select { flex: 1; min-width: 0; }
      .act-row { display: flex; align-items: baseline; gap: var(--s3); padding: 6px var(--s1); border-bottom: 1px solid var(--line-soft); font-size: 14px; }
      .act-action { color: var(--duty); font-size: 12px; min-width: 120px; }
      .act-who { flex: 1; color: var(--ink-2); }
      .act-when { color: var(--ink-3); font-size: 12px; }
      @media (max-width: 1000px) { :host { gap: var(--s5); } }
    `,
  ],
})
export class TaskLinksComponent implements OnChanges {
  private taskService = inject(TaskService);

  taskId = input.required<number>();
  /** User-facing message when a dependency change fails. */
  failed = output<string>();

  deps = signal<Deps>({ blocked_by: [], blocks: [] });
  activity = signal<Activity[]>([]);
  allTasks = signal<Task[]>([]);
  visible = signal(8);
  pickDepId: number | null = null;

  ngOnChanges(): void {
    this.visible.set(8);
    this.load();
  }

  candidates(): Task[] {
    const linked = new Set(this.deps().blocked_by.map((d) => d.depends_on.id));
    return this.allTasks().filter((t) => t.id !== this.taskId() && !linked.has(t.id) && t.status !== 'done');
  }

  private load(): void {
    const id = this.taskId();
    this.taskService.dependencies(id).subscribe((d) => this.deps.set(d));
    this.taskService.activity(id).subscribe((a) => this.activity.set(a));
    // the picker's task list barely changes while the drawer is open: fetch it once
    if (this.allTasks().length === 0) {
      this.taskService.list().subscribe((t) => this.allTasks.set(t));
    }
  }

  async addDep(): Promise<void> {
    if (!this.pickDepId) {
      return;
    }
    try {
      await firstValueFrom(this.taskService.addDependency(this.taskId(), this.pickDepId));
      this.pickDepId = null;
      this.load();
    } catch {
      this.failed.emit("Could not link that task. Two tasks can't wait for each other, even through other tasks.");
    }
  }

  async removeDep(depId: number): Promise<void> {
    try {
      await firstValueFrom(this.taskService.removeDependency(this.taskId(), depId));
      this.load();
    } catch {
      this.failed.emit('Could not remove the link. Try again.');
    }
  }
}
