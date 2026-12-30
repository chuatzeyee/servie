import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { timeZones } from '../../../core/time-zones';
import { ADMIN_STYLES } from '../admin-ui';
import { SECTION_STYLES } from '../settings-styles';
import { MONTH_NAMES } from './fields';
import { SettingsDraft } from './settings-draft';

/** 'Tuesday 14:05' in a zone; '' when this browser does not know it. */
export function timeIn(timeZone: string, when: Date): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(when).replace(',', '');
  } catch {
    return '';
  }
}

/** Settings, Calendar: whose "today" it is, and when the year begins. */
@Component({
  selector: 'app-calendar-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head"><div><h2 tabindex="-1">Calendar</h2><p class="sub">Your time zone, and when your financial year starts.</p></div></header>
      <div class="field">
        <div class="field-l">
          <label for="org-timezone">Time zone</label>
          <span class="help" id="org-timezone-help">Sets which day counts as "today" for tickets, due dates and leave. It's the same for everyone, wherever they are.</span>
        </div>
        <div class="ctl">
          <select id="org-timezone" class="input" aria-describedby="org-timezone-help" (change)="draft.set({ timezone: $any($event.target).value })">
            @for (z of zones(); track z) {<option [value]="z" [selected]="z === draft.shown().timezone">{{ z.replaceAll('_', ' ') }}</option>}
          </select>
          @if (draft.errors()['timezone']; as error) {<p class="bad" role="alert">{{ error }}</p>}
          @if (now(); as time) {<p class="below">It is {{ time }} there now.</p>}
          @if (draft.shown().timezone !== own) {<button type="button" class="quiet" (click)="draft.set({ timezone: own })">Use this computer's, {{ own.replaceAll('_', ' ') }}</button>}
        </div>
      </div>
      <div class="field">
        <div class="field-l">
          <label for="org-fy_start_month">Financial year starts in</label>
          <span class="help" id="org-fy-help">Ticket periods such as "This financial year" start in this month.</span>
        </div>
        <div class="ctl">
          <select id="org-fy_start_month" class="input" aria-describedby="org-fy-help" (change)="draft.set({ fy_start_month: +$any($event.target).value })">
            @for (m of months; track m; let i = $index) {<option [value]="i + 1" [selected]="i + 1 === draft.shown().fy_start_month">{{ m }}</option>}
          </select>
          <p class="below">{{ year() }}</p>
        </div>
      </div>
    </section>
  `,
  styles: [ADMIN_STYLES, SECTION_STYLES],
})
export class CalendarCardComponent {
  protected readonly draft = inject(SettingsDraft);
  protected readonly months = MONTH_NAMES;
  protected readonly own = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  protected readonly zones = computed(() => timeZones(this.draft.shown().timezone));
  protected readonly now = computed(() => timeIn(this.draft.shown().timezone, new Date()));
  protected readonly year = computed(() => {
    const month = this.draft.shown().fy_start_month;
    return month === 1 ? 'January to December, the calendar year.' : `${MONTH_NAMES[month - 1]} to ${MONTH_NAMES[month - 2]}.`;
  });
}
