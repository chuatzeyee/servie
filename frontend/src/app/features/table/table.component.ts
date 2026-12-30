import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import {
  STATUS_LABELS,
  Task,
  TaskStatus,
} from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { TaskService } from '../tasks/task.service';
import { TaskDrawerComponent } from '../tasks/task-drawer.component';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { TABLE_STYLES } from './table.styles';

type GroupBy = 'status' | 'category' | 'owner';

interface Group {
  key: string;
  label: string;
  tasks: Task[];
}

@Component({
  selector: 'app-table',
  standalone: true,
  imports: [DatePipe, FormsModule, TaskDrawerComponent, SkeletonComponent],
  template: `
    <div class="page-head">
      <h1>Table</h1>
      <div class="page-actions group-pick">
        <label for="groupby">Group by</label>
        <select id="groupby" class="input tool" [(ngModel)]="groupBy" (ngModelChange)="regroup()">
          <option value="status">Status</option>
          <option value="category">Category</option>
          <option value="owner">Owner</option>
        </select>
      </div>
    </div>

    @if (!loaded()) {
      <app-skeleton [count]="2" [height]="220" />
    } @else {
      @for (g of groups(); track g.key; let gi = $index) {
        <section class="tgroup card enter" [style.--i]="gi">
          <header class="tg-head">
            <span class="tg-label">{{ g.label }}</span>
            <span class="tg-count mono">{{ g.tasks.length }}</span>
          </header>
          <div class="tg-scroll">
            <table>
              <thead>
                <tr><th class="col-title">Task</th><th>Status</th><th>Priority</th><th>Owner</th><th>Due</th><th>Tags</th></tr>
              </thead>
              <tbody>
                @for (t of g.tasks; track t.id) {
                  <tr>
                    <td class="col-title"><button class="t-title" (click)="open(t)">{{ t.title }}</button></td>
                    <td>
                      <select class="input cell-sel" aria-label="Status" [attr.data-s]="t.status" [ngModel]="t.status" (ngModelChange)="setStatus(t, $event)">
                        <option value="backlog">Backlog</option>
                        <option value="in_progress">In Progress</option>
                        <option value="blocked">Blocked</option>
                        <option value="done">Done</option>
                      </select>
                    </td>
                    <td>
                      <select class="input cell-sel" aria-label="Priority" [ngModel]="t.priority" (ngModelChange)="setPriority(t, $event)">
                        <option value="low">Low</option>
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </td>
                    <td class="t-owner">{{ t.owner.full_name.split(' ')[0] }}</td>
                    <td><input class="input cell-date" aria-label="Due date" type="date" [ngModel]="t.end_date" (ngModelChange)="setDue(t, $event)" /></td>
                    <td><div class="t-tags">
                      @for (tag of t.tags.slice(0, 3); track tag) {
                        <span class="tag">{{ tag }}</span>
                      }
                    </div></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <!-- phone: one tappable row per task; editing happens in the drawer -->
          <ul class="rows">
            @for (t of g.tasks; track t.id) {
              <li>
                <button class="row" (click)="open(t)">
                  <span class="row-title">{{ t.title }}</span>
                  <span class="row-meta">
                    <span class="pill" [attr.data-s]="t.status">{{ statusLabels[t.status] }}</span>
                    @if (t.priority === 'high' || t.priority === 'urgent') {
                      <span class="prio" [attr.data-p]="t.priority">{{ t.priority === 'urgent' ? 'Urgent' : 'High' }}</span>
                    }
                    <span class="who mono" [attr.aria-label]="t.owner.full_name">{{ initials(t.owner.full_name) }}</span>
                    @if (t.end_date) {
                      <span class="due mono">{{ t.end_date | date: 'd MMM' }}</span>
                    }
                  </span>
                </button>
              </li>
            }
          </ul>
        </section>
      } @empty {
        <p class="empty">No tasks yet. Add your first one on the Board.</p>
      }
    }

    @if (error()) {
      <div class="tbl-error enter" role="alert">{{ error() }}</div>
    }

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved()" (deleted)="onSaved()" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, TABLE_STYLES],
})
export class TableComponent implements OnInit {
  private taskService = inject(TaskService);
  private readonly ref = inject(ReferenceService);

  statusLabels = STATUS_LABELS;
  tasks = signal<Task[]>([]);
  loaded = signal(false);
  groupBy: GroupBy = 'status';
  drawerOpen = signal(false);
  selected = signal<Task | null>(null);
  error = signal('');
  private reloadSeq = 0;
  private openSeq = 0;

  groups = computed<Group[]>(() => {
    const byCategory = this.groupBy === 'category';
    // starting from the list puts its categories first and in order
    const map = new Map<string, Task[]>(byCategory ? this.ref.categories().map((c) => [c.key, []]) : []);
    for (const t of this.tasks()) {
      const key =
        this.groupBy === 'status'
          ? STATUS_LABELS[t.status]
          : byCategory
            ? t.category
            : t.owner.full_name;
      if (!map.has(key)) {
        map.set(key, []);
      }
      map.get(key)!.push(t);
    }
    const groups = [...map.entries()].filter(([, tasks]) => tasks.length);
    if (!byCategory) {
      return groups.map(([key, tasks]) => ({ key, label: key, tasks }));
    }
    return groups
      .sort(([a], [b]) => Number(!a) - Number(!b))
      .map(([key, tasks]) => ({ key, label: key ? this.ref.categoryName(key) : 'No category', tasks }));
  });

  ngOnInit(): void {
    void this.ref.load();
    this.reload();
  }

  reload(): void {
    // monotonic guard: a stale list response can't revert a newer edit
    const seq = ++this.reloadSeq;
    this.taskService.list().subscribe({
      next: (t) => {
        if (seq === this.reloadSeq) {
          this.tasks.set(t);
          this.loaded.set(true);
        }
      },
      error: () => {
        this.loaded.set(true);
        this.error.set('Could not load the tasks. Refresh to try again.');
      },
    });
  }

  initials(name: string): string {
    return name
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  regroup(): void {
    this.tasks.set([...this.tasks()]);
  }

  async setStatus(t: Task, status: TaskStatus): Promise<void> {
    await this.inlineEdit(() => firstValueFrom(this.taskService.setStatus(t.id, status)));
  }

  async setPriority(t: Task, priority: string): Promise<void> {
    await this.inlineEdit(() => firstValueFrom(this.taskService.update(t.id, { priority })));
  }

  async setDue(t: Task, end_date: string | null): Promise<void> {
    await this.inlineEdit(() =>
      firstValueFrom(this.taskService.update(t.id, { end_date: end_date || null })),
    );
  }

  private async inlineEdit(op: () => Promise<unknown>): Promise<void> {
    this.error.set('');
    try {
      await op();
    } catch {
      this.error.set('Could not save that change. Try again.');
      setTimeout(() => this.error.set(''), 4000);
    } finally {
      this.reload();
    }
  }

  open(t: Task): void {
    const seq = ++this.openSeq;
    this.taskService.get(t.id).subscribe({
      next: (full) => {
        if (seq === this.openSeq) {
          this.selected.set(full);
          this.drawerOpen.set(true);
        }
      },
      error: () => {
        if (seq === this.openSeq) {
          this.error.set('Could not open that task. It may have been deleted.');
          this.reload();
        }
      },
    });
  }

  onSaved(): void {
    this.drawerOpen.set(false);
    this.reload();
  }
}
