import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NEUTRAL_WORDS } from '../../../core/org-profile.service';
import { ADMIN_STYLES } from '../admin-ui';
import { SECTION_STYLES } from '../settings-styles';
import { LineField } from './fields';
import { LineFieldComponent } from './line-field.component';

/** The names that people may change, each with where it is seen. */
export const WORDS: readonly LineField[] = [
  { key: 'interaction', label: 'Walk-ups', max: 60, standard: NEUTRAL_WORDS.dataset_labels.interaction, help: 'Help given at the desk. Seen in ticket reports, the weekly email and where tickets are uploaded.' },
  { key: 'incident', label: 'Incidents', max: 60, standard: NEUTRAL_WORDS.dataset_labels.incident, help: 'Faults and tickets that were logged. Seen in the same places as walk-ups.' },
  { key: 'storage_label', label: 'Storage devices', max: 60, standard: NEUTRAL_WORDS.storage_label, help: 'The tab in Inventory where storage devices are lent and returned.' },
  { key: 'weekly_label', label: 'Weekly update', max: 80, standard: 'Management Weekly Update', help: 'The title of the weekly report, and the subject of its email.' },
  { key: 'weekly_recipient', label: 'Weekly update goes to', max: 80, placeholder: 'Hello', help: 'The name that the weekly email begins with. Empty: it begins with "Hello".' },
];
export const TICKET_SYSTEM: readonly LineField[] = [
  { key: 'ticket_system_name', label: 'Name', max: 60, placeholder: 'None', help: 'What pages call it, such as ServiceNow. Empty: "the ticket system".' },
  { key: 'ticket_system_url', label: 'Address', max: 200, placeholder: 'https://', help: 'Where "Raise a ticket" and the articles in IT help lead. Empty: no links are shown.' },
];

/** A section of Settings that is nothing but lines of text. */
@Component({
  selector: 'app-lines-card',
  standalone: true,
  imports: [LineFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head"><div><h2 tabindex="-1">{{ title() }}</h2><p class="sub">{{ about() }}</p></div></header>
      @for (f of fields(); track f.key) {<app-line-field [field]="f" />}
    </section>
  `,
  styles: [ADMIN_STYLES, SECTION_STYLES],
})
export class LinesCardComponent {
  readonly title = input.required<string>();
  readonly about = input.required<string>();
  readonly fields = input.required<readonly LineField[]>();
}
