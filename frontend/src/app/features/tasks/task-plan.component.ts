import { Component, inject, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { ChecklistItem } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { TASK_SECTION_STYLES } from './task-section.styles';

export interface DraftMilestone {
  label: string;
  due_date: string | null;
  done: boolean;
}

/** Task drawer section: milestones, checklist and tags. Lists are replaced, never spliced. */
@Component({
  selector: 'app-task-plan',
  standalone: true,
  imports: [FormsModule, NgIcon],
  providers: [provideIcons({ lucidePlus, lucideX })],
  template: `
    <section class="sect">
      <h3 class="sect-title">Plan</h3>
      <div>
        <label class="field">Milestones</label>
        @for (m of milestones(); track $index) {
          <div class="mile-row enter-fade">
            <input class="input" [(ngModel)]="m.label" placeholder="e.g. POC" aria-label="Milestone label" />
            <input class="input date-w" type="date" [(ngModel)]="m.due_date" aria-label="Milestone due date" />
            <label class="tick" title="Done">
              <input type="checkbox" [(ngModel)]="m.done" aria-label="Milestone done" />
            </label>
            <button class="icon-btn btn-ghost rm" (click)="removeMilestone($index)" aria-label="Remove milestone"><ng-icon name="lucideX" size="16" aria-hidden="true" /></button>
          </div>
        }
        <button class="btn btn-sm btn-ghost add" (click)="addMilestone()">
          <ng-icon name="lucidePlus" size="16" aria-hidden="true" />Add milestone
        </button>
      </div>

      <div>
        <label class="field">Checklist</label>
        @for (c of checklist(); track $index) {
          <div class="check-row enter-fade">
            <label class="tick">
              <input type="checkbox" [(ngModel)]="c.done" aria-label="Checklist item done" />
            </label>
            <input class="input" [(ngModel)]="c.text" placeholder="Step" aria-label="Checklist item" />
            <button class="icon-btn btn-ghost rm" (click)="removeStep($index)" aria-label="Remove checklist item"><ng-icon name="lucideX" size="16" aria-hidden="true" /></button>
          </div>
        }
        <button class="btn btn-sm btn-ghost add" (click)="addStep()">
          <ng-icon name="lucidePlus" size="16" aria-hidden="true" />Add step
        </button>
      </div>

      <div>
        <label class="field" for="task-tags">Tags</label>
        <input id="task-tags" class="input" [(ngModel)]="tags" [placeholder]="'Separate with commas, e.g. licensing, ' + org.words().storage_item.toLowerCase()" />
      </div>
    </section>
  `,
  styles: [
    TASK_SECTION_STYLES,
    `
      .mile-row { display: grid; grid-template-columns: 1fr auto auto auto; gap: var(--s2); align-items: center; margin-bottom: var(--s2); }
      .check-row { display: grid; grid-template-columns: auto 1fr auto; gap: var(--s2); align-items: center; margin-bottom: var(--s2); }
      input.input.date-w { width: 170px; min-width: 0; }
      .tick {
        display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; cursor: pointer;
        border-radius: var(--r2); background: var(--well); border: 1px solid var(--line); box-shadow: var(--neu-inset);
      }
      .tick input { width: 18px; height: 18px; accent-color: var(--ok); transition: transform var(--dur-2) var(--ease-key); }
      .tick input:checked { transform: scale(1.1); }
      @media (max-width: 600px) {
        .mile-row { grid-template-columns: 1fr auto auto; grid-template-areas: 'label label label' 'date tick rm'; }
        .mile-row > .input:first-child { grid-area: label; }
        .mile-row > input.input.date-w { grid-area: date; width: auto; }
        .mile-row > .tick { grid-area: tick; }
        .mile-row > .rm { grid-area: rm; }
      }
    `,
  ],
})
export class TaskPlanComponent {
  protected readonly org = inject(OrgProfileService);
  milestones = model.required<DraftMilestone[]>();
  checklist = model.required<ChecklistItem[]>();
  tags = model.required<string>();

  addMilestone(): void {
    this.milestones.update((ms) => [...ms, { label: '', due_date: null, done: false }]);
  }

  removeMilestone(index: number): void {
    this.milestones.update((ms) => ms.filter((_, i) => i !== index));
  }

  addStep(): void {
    this.checklist.update((cs) => [...cs, { text: '', done: false }]);
  }

  removeStep(index: number): void {
    this.checklist.update((cs) => cs.filter((_, i) => i !== index));
  }
}
