import { HttpErrorResponse } from '@angular/common/http';
import { Component, EventEmitter, Input, OnChanges, Output, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFlag, lucideTrash2, lucideX } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import {
  ChecklistItem,
  Priority,
  Recurrence,
  Task,
  TaskStatus,
} from '../../core/models';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { ReferenceService } from '../../core/reference.service';
import { parseErrorDetail } from '../admin/admin-error.util';
import { ListFieldComponent } from '../inventory/list-field.component';
import { TaskService } from './task.service';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { TASK_DRAWER_STYLES } from './task-drawer.styles';
import { TASK_SECTION_STYLES } from './task-section.styles';
import { TaskPeopleComponent } from './task-people.component';
import { DraftMilestone, TaskPlanComponent } from './task-plan.component';
import { TaskLinksComponent } from './task-links.component';
import { TaskDiscussionComponent } from './task-discussion.component';

@Component({
  selector: 'app-task-drawer',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [
    FormsModule,
    ListFieldComponent,
    NgIcon,
    SheetDragDirective,
    TaskPeopleComponent,
    TaskPlanComponent,
    TaskLinksComponent,
    TaskDiscussionComponent,
  ],
  providers: [provideIcons({ lucideFlag, lucideTrash2, lucideX })],
  template: `
    <div class="scrim" (click)="close.emit()"></div>
    <aside class="drawer" role="dialog" aria-modal="true" [attr.aria-label]="task ? 'Edit task' : 'New task'" appSheetDrag (dismiss)="close.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <header class="drawer-head">
        <div>
          <span class="drawer-kicker mono">{{ task ? 'Edit task' : 'New task' }}</span>
          <h2>{{ task ? task.title : 'What needs doing?' }}</h2>
        </div>
        <button class="icon-btn btn-ghost close-x" (click)="close.emit()" aria-label="Close"><ng-icon name="lucideX" size="20" aria-hidden="true" /></button>
      </header>

      <div class="drawer-body">
        <!-- essentials -->
        <section class="sect">
          <input
            class="input title-input"
            [(ngModel)]="draft.title"
            [placeholder]="'Task title, e.g. ' + org.words().example_task"
            aria-label="Title"
          />

          <div class="row-3 wide-first">
            <app-list-field
              list="categories"
              fieldId="t-cat"
              [value]="draft.category ?? ref.defaultCategory()"
              [blank]="mayHaveNoCategory ? 'No category' : ''"
              (picked)="draft.category = $event"
            />
            <div>
              <label class="field">Priority</label>
              <select class="input" [(ngModel)]="draft.priority">
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label class="field">Status</label>
              <select class="input" [(ngModel)]="draft.status">
                <option value="backlog">Backlog</option>
                <option value="in_progress">In Progress</option>
                <option value="blocked">Blocked</option>
                <option value="done">Done</option>
              </select>
            </div>
          </div>

          <div class="row-3 wide-last">
            <div>
              <label class="field">Start</label>
              <input class="input" type="date" [(ngModel)]="draft.start_date" />
            </div>
            <div>
              <label class="field">Due</label>
              <input class="input" type="date" [(ngModel)]="draft.end_date" />
            </div>
            <div>
              <label class="field">Repeats</label>
              <select class="input" [(ngModel)]="draft.recurring">
                <option value="none">Never</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
              </select>
            </div>
          </div>

          <div>
            <label class="field">Description</label>
            <textarea
              class="input"
              rows="3"
              [(ngModel)]="draft.description"
              placeholder="Background, links, anything your team should know"
            ></textarea>
          </div>

          <label class="huddle-flag" [class.flag-on]="draft.raise_at_huddle">
            <input type="checkbox" [(ngModel)]="draft.raise_at_huddle" />
            <ng-icon class="flag-glyph" name="lucideFlag" size="16" aria-hidden="true" />
            <span>
              <strong>Raise at the next huddle</strong>
              <small>This task goes on the huddle agenda for you</small>
            </span>
          </label>
        </section>

        <app-task-people [draft]="draft" />

        <!-- blockers and needs -->
        <section class="sect">
          <h3 class="sect-title">Blockers &amp; needs</h3>
          <div class="row-2">
            <div>
              <label class="field">Approval needed</label>
              <input
                class="input"
                [(ngModel)]="draft.approval_needed"
                [placeholder]="org.words().example_approval"
              />
            </div>
            <div>
              <label class="field">Approval due</label>
              <input class="input" type="date" [(ngModel)]="draft.approval_due" />
            </div>
          </div>
          <div>
            <label class="field">Waiting for</label>
            <input
              class="input"
              [(ngModel)]="draft.blocked_on"
              [placeholder]="'e.g. ' + org.words().example_blocker"
            />
          </div>
          <div class="row-2">
            <div>
              <label class="field">Support needed</label>
              <textarea
                class="input"
                rows="2"
                [(ngModel)]="draft.support_needed"
                placeholder="Who or what would unblock this?"
              ></textarea>
            </div>
            <div>
              <label class="field">Access needed</label>
              <textarea
                class="input"
                rows="2"
                [(ngModel)]="draft.accesses_needed"
                placeholder="Systems, rooms, portals"
              ></textarea>
            </div>
          </div>
        </section>

        <app-task-plan [(milestones)]="milestones" [(checklist)]="checklist" [(tags)]="tagsText" />

        @if (task) {
          <app-task-links [taskId]="task.id" (failed)="error.set($event)" />
          <app-task-discussion [task]="task" (failed)="error.set($event)" />
        }

        @if (task && canDelete()) {
          <section class="danger-zone">
            <button class="btn btn-danger" (click)="remove()"><ng-icon name="lucideTrash2" size="16" aria-hidden="true" />Delete task</button>
          </section>
        }

        @if (error()) {
          <div class="error enter" role="alert">{{ error() }}</div>
        }
      </div>

      <footer class="drawer-foot">
        <button class="btn" (click)="close.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="save()" [disabled]="busy() || !draft.title.trim()">
          {{ busy() ? 'Saving' : task ? 'Save changes' : 'Create task' }}
        </button>
      </footer>
    </aside>
  `,
  styles: [TASK_SECTION_STYLES, TASK_DRAWER_STYLES],
})
export class TaskDrawerComponent implements OnChanges {
  protected readonly org = inject(OrgProfileService);
  private taskService = inject(TaskService);
  private auth = inject(AuthService);

  @Input() task: Task | null = null;
  @Output() close = new EventEmitter<void>();
  @Output() saved = new EventEmitter<Task>();
  @Output() deleted = new EventEmitter<number>();

  protected readonly ref = inject(ReferenceService);

  busy = signal(false);
  error = signal('');
  me = this.auth.user();
  draft = this.emptyDraft();
  tagsText = '';
  checklist: ChecklistItem[] = [];
  milestones: DraftMilestone[] = [];

  ngOnChanges(): void {
    if (this.task) {
      const t = this.task;
      this.draft = {
        title: t.title,
        description: t.description,
        category: t.category,
        status: t.status,
        priority: t.priority,
        start_date: t.start_date,
        end_date: t.end_date,
        approval_needed: t.approval_needed,
        approval_due: t.approval_due,
        blocked_on: t.blocked_on,
        support_needed: t.support_needed,
        accesses_needed: t.accesses_needed,
        external_stakeholders: t.external_stakeholders,
        raise_at_huddle: t.raise_at_huddle,
        recurring: t.recurring,
        collaborator_ids: t.collaborators.map((c) => c.id),
      };
      this.tagsText = t.tags.join(', ');
      this.checklist = t.checklist.map((c) => ({ ...c }));
      this.milestones = t.milestones.map((m) => ({
        label: m.label,
        due_date: m.due_date,
        done: m.done,
      }));
    } else {
      this.draft = this.emptyDraft();
      this.tagsText = '';
      this.checklist = [];
      this.milestones = [];
    }
    this.error.set('');
  }

  private emptyDraft() {
    return {
      title: '',
      description: '',
      category: null as string | null, // not picked
      status: 'backlog' as TaskStatus,
      priority: 'normal' as Priority,
      start_date: null as string | null,
      end_date: null as string | null,
      approval_needed: '',
      approval_due: null as string | null,
      blocked_on: '',
      support_needed: '',
      accesses_needed: '',
      external_stakeholders: '',
      raise_at_huddle: false,
      recurring: 'none' as Recurrence,
      collaborator_ids: [] as number[],
    };
  }

  /** Only where Other cannot stand for it, or the task has none already. */
  protected get mayHaveNoCategory(): boolean {
    return this.task?.category === '' || (this.ref.loaded() && !this.ref.defaultCategory());
  }

  canDelete(): boolean {
    if (!this.task || !this.me) {
      return false;
    }
    return this.task.owner.id === this.me.id || this.auth.can('tasks', 'manage');
  }

  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    const tags = this.tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const payload = {
      ...this.draft,
      tags,
      checklist: this.checklist.filter((c) => c.text.trim()),
      milestones: this.milestones.filter((m) => m.label.trim()),
    };
    try {
      let saved = this.task
        ? await firstValueFrom(this.taskService.update(this.task.id, payload))
        : await firstValueFrom(this.taskService.create(payload));
      // create() already stores checklist+milestones from the body; on update
      // they need their own PUTs (PATCH ignores them).
      if (this.task) {
        await firstValueFrom(this.taskService.replaceChecklist(saved.id, payload.checklist));
        saved = await firstValueFrom(
          this.taskService.replaceMilestones(saved.id, payload.milestones),
        );
      }
      this.saved.emit(saved);
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      this.error.set(
        (status === 422 && parseErrorDetail(e)) || 'Could not save the task. Check what you entered and try again.',
      );
      // refused: the category may have been deleted meanwhile
      if (status >= 400 && status < 500) void this.ref.load();
    } finally {
      this.busy.set(false);
    }
  }

  async remove(): Promise<void> {
    if (!this.task) {
      return;
    }
    if (!confirm(`Delete "${this.task.title}"? Its checklist, milestones and comments go with it, and you can't get them back.`)) {
      return;
    }
    await firstValueFrom(this.taskService.remove(this.task.id));
    this.deleted.emit(this.task.id);
  }
}
