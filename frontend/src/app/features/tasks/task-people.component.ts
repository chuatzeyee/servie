import { Component, inject, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { User } from '../../core/models';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { TaskService } from './task.service';
import { TASK_SECTION_STYLES } from './task-section.styles';

/** The fields of the drawer's draft this section edits. */
export interface PeopleDraft {
  collaborator_ids: number[];
  external_stakeholders: string;
}

/** Task drawer section: collaborators (toggle pills) and external stakeholders. */
@Component({
  selector: 'app-task-people',
  standalone: true,
  imports: [FormsModule, NgIcon],
  providers: [provideIcons({ lucideCheck })],
  template: `
    <section class="sect">
      <h3 class="sect-title">People</h3>
      <div>
        <label class="field" id="collab-label">Working with</label>
        <div class="collab-list" role="group" aria-labelledby="collab-label">
          @for (u of users(); track u.id) {
            @if (u.id !== meId) {
              <button
                type="button"
                class="collab"
                [class.picked]="draft().collaborator_ids.includes(u.id)"
                [attr.aria-pressed]="draft().collaborator_ids.includes(u.id)"
                (click)="toggle(u.id)"
              >
                @if (draft().collaborator_ids.includes(u.id)) {
                  <ng-icon name="lucideCheck" size="14" aria-hidden="true" />
                }
                {{ u.full_name }}
              </button>
            }
          }
        </div>
      </div>
      <div>
        <label class="field" for="ext-stake">People outside your team</label>
        <input
          id="ext-stake"
          class="input"
          [(ngModel)]="draft().external_stakeholders"
          [placeholder]="'e.g. ' + org.words().example_people"
        />
      </div>
    </section>
  `,
  styles: [
    TASK_SECTION_STYLES,
    `
      .collab-list { display: flex; flex-wrap: wrap; gap: var(--s2); }
      .collab {
        display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 16px; border-radius: 999px;
        border: 1px solid var(--line); background: var(--well); color: var(--ink-2); font: inherit; font-size: 15px; cursor: pointer;
        box-shadow: var(--neu-key);
        transition: background-color var(--dur-1, 140ms) ease-out, border-color var(--dur-1, 140ms) ease-out,
          color var(--dur-1, 140ms) ease-out, transform var(--dur-1, 140ms) ease-out, box-shadow var(--dur-2) var(--ease-out);
      }
      .collab:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
      .collab.picked { background: var(--duty-tint); border-color: var(--duty); color: var(--duty); font-weight: 600; box-shadow: var(--neu-latched); }
      .collab:disabled { box-shadow: none; }
      .collab.picked ng-icon { animation: collab-tick var(--dur-2) var(--ease-key) both; }
      @keyframes collab-tick { from { transform: scale(0); } }
      @media (hover: hover) {
        .collab:not(.picked):hover { border-color: var(--line-strong); color: var(--ink); }
        .collab:not(.picked):not(:disabled):hover { transform: translateY(-1px); }
      }
    `,
  ],
})
export class TaskPeopleComponent {
  protected readonly org = inject(OrgProfileService);
  private taskService = inject(TaskService);

  /** The drawer's draft; this section writes collaborator_ids and external_stakeholders on it. */
  draft = input.required<PeopleDraft>();

  users = signal<User[]>([]);
  meId = inject(AuthService).user()?.id ?? null;

  constructor() {
    this.taskService.users().subscribe((users) => this.users.set(users));
  }

  toggle(id: number): void {
    const d = this.draft();
    const ids = d.collaborator_ids;
    d.collaborator_ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  }
}
