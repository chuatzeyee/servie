import { Component, OnInit, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown } from '@ng-icons/lucide';
import { CountUpDirective } from '../../core/count-up.directive';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { WORKLOAD_STYLES } from './workload.styles';
import { DatePipe } from '@angular/common';
import { ApiService } from '../../core/api.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { STATUS_LABELS, Task, User } from '../../core/models';
import { TaskDrawerComponent } from '../tasks/task-drawer.component';
import { TaskService } from '../tasks/task.service';

interface WorkloadCell {
  user: User;
  open_count: number;
  due_week: number;
  overdue: number;
  blocked: number;
  urgent: number;
  tasks: Task[];
}

@Component({
  selector: 'app-workload',
  standalone: true,
  imports: [DatePipe, NgIcon, TaskDrawerComponent, CountUpDirective, SkeletonComponent],
  providers: [provideIcons({ lucideChevronDown })],
  template: `
    <div class="page-head">
      <h1>Workload</h1>
    </div>

    @if (cells(); as list) {
      <div class="people">
        @for (cell of list; track cell.user.id; let i = $index) {
          <section class="person card enter" [style.--i]="i < 12 ? i : 12" [class.idle]="!cell.open_count" [class.open]="isOpen(cell.user.id)">
            <header class="p-head">
              <span class="p-avatar mono" aria-hidden="true">{{ initials(cell.user.full_name) }}</span>
              <div class="p-id">
                <span class="p-name">{{ cell.user.full_name }}</span>
                @if (cell.user.job_title; as title) {<span class="p-role">{{ title }}</span>}
              </div>
              @if (cell.open_count) {
                <div class="p-load" [attr.data-load]="loadLevel(cell)">
                  <span class="p-count mono" [appCountUp]="cell.open_count"></span>
                  <span class="p-count-l">open</span>
                </div>
              } @else {
                <span class="avail">Available</span>
              }
            </header>

            <div class="p-foot">
              @if (cell.overdue || cell.blocked || cell.due_week || cell.urgent) {
                <div class="p-meters">
                  @if (cell.overdue) {
                    <span class="meter" data-k="overdue">{{ cell.overdue }} overdue</span>
                  }
                  @if (cell.blocked) {
                    <span class="meter" data-k="blocked">{{ cell.blocked }} blocked</span>
                  }
                  @if (cell.due_week) {
                    <span class="meter" data-k="week">{{ cell.due_week }} due this week</span>
                  }
                  @if (cell.urgent) {
                    <span class="meter" data-k="urgent">{{ cell.urgent }} urgent</span>
                  }
                </div>
              }
              @if (cell.tasks.length) {
                <button class="disclose" [attr.aria-expanded]="isOpen(cell.user.id)" [attr.aria-label]="(isOpen(cell.user.id) ? 'Hide tasks of ' : 'Show tasks of ') + cell.user.full_name" (click)="toggle(cell.user.id)">
                  {{ isOpen(cell.user.id) ? 'Hide' : cell.tasks.length + (cell.tasks.length === 1 ? ' task' : ' tasks') }}
                  <ng-icon name="lucideChevronDown" size="18" aria-hidden="true" />
                </button>
              }
            </div>

            @if (cell.tasks.length) {
              <div class="p-tasks-wrap">
                <div class="p-tasks">
                  @for (t of cell.tasks; track t.id) {
                    <button class="p-task" (click)="open(t)">
                      <span class="p-dot" [attr.data-s]="t.status"></span>
                      <span class="p-task-main">
                        <span class="p-task-title">{{ t.title }}</span>
                        <span class="p-status" [attr.data-s]="t.status">{{ statusLabel(t) }}</span>
                      </span>
                      <span class="p-due mono">{{ t.end_date ? (t.end_date | date: 'd MMM') : '' }}</span>
                    </button>
                  }
                </div>
              </div>
            } @else {
              <p class="empty">Nothing open. {{ org.words().free_note }}</p>
            }
          </section>
        }
      </div>
    } @else {
      <div class="people"><app-skeleton [count]="3" [height]="200" /><app-skeleton [count]="3" [height]="200" /></div>
    }

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved()" (deleted)="onSaved()" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, WORKLOAD_STYLES],
})
export class WorkloadComponent implements OnInit {
  protected readonly org = inject(OrgProfileService);
  private api = inject(ApiService);
  private taskService = inject(TaskService);

  cells = signal<WorkloadCell[] | null>(null);
  private openIds = signal<ReadonlySet<number>>(new Set());
  drawerOpen = signal(false);
  selected = signal<Task | null>(null);
  private openSeq = 0;

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.api.get<WorkloadCell[]>('/workload').subscribe({
      // busiest first: overdue work, then open count
      next: (c) => this.cells.set([...c].sort((a, b) => b.overdue - a.overdue || b.open_count - a.open_count)),
      error: () => this.cells.set([]),
    });
  }

  isOpen(id: number): boolean {
    return this.openIds().has(id);
  }

  toggle(id: number): void {
    const next = new Set(this.openIds());
    if (!next.delete(id)) {
      next.add(id);
    }
    this.openIds.set(next);
  }

  initials(name: string): string {
    return name
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  statusLabel(t: Task): string {
    return STATUS_LABELS[t.status] ?? t.status;
  }

  loadLevel(cell: WorkloadCell): string {
    if (cell.overdue > 1 || cell.open_count >= 6) {
      return 'high';
    }
    if (cell.open_count >= 3) {
      return 'medium';
    }
    return 'low';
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
      error: () => this.reload(),
    });
  }

  onSaved(): void {
    this.drawerOpen.set(false);
    this.reload();
  }
}
