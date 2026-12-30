import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { OrgProfileService } from '../../../core/org-profile.service';
import { ExclusionsStore } from '../state/exclusions-store';
import { TicketsStore } from '../state/tickets-store';
import { CardComponent } from '../ui/card.component';
import { TopicPickerComponent } from '../ui/topic-picker.component';

/**
 * Settings, Classification rules: the excluded topics, the same list the filter bar's 'Excluded'
 * popover shows (ExclusionsStore), so a topic ticked on the Brief is ticked here.
 */
@Component({
  selector: 'app-excluded-topics',
  standalone: true,
  imports: [CardComponent, TopicPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tk-card title="Excluded topics" [sub]="sub()">
      <span card-actions class="state" [class.on]="count() > 0">{{ count() ? count() + ' excluded' : 'None excluded' }}</span>
      <tk-topic-picker [height]="360" [limit]="80" />
    </tk-card>
  `,
  styles: `
    :host { display: block; }
    .state {
      padding: 4px 12px; border-radius: 999px; border: 1px solid var(--line); color: var(--ink-3); font-size: 12.5px; font-weight: 600; white-space: nowrap;
    }
    .state.on { border-color: transparent; background: var(--duty-tint); color: var(--duty-hover); }
  `,
})
export class ExcludedTopicsComponent {
  private readonly ex = inject(ExclusionsStore);
  private readonly tickets = inject(TicketsStore);
  private readonly org = inject(OrgProfileService);
  protected readonly count = computed(() => this.ex.topics().length);
  protected readonly sub = computed(() =>
    this.tickets.view().noise === 'hide'
      ? `Topics that are not incidents or problems, such as ${this.org.words().example_excluded_topic}. While Hide alerts is on, they are left out of every figure, like monitoring alerts. The Excluded button above the Brief shows the same list.`
      : 'Topics that are not incidents or problems. Hide alerts is off, so they are counted now. Turn it on to leave them out. The Excluded button above the Brief shows the same list.',
  );
}
