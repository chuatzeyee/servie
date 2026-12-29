import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ADMIN_STYLES } from '../admin-ui';
import { SECTION_STYLES } from '../settings-styles';
import { LineField } from './fields';
import { SettingsDraft } from './settings-draft';

/** One line of text of the settings: its name, what it does, and the way back to the app's own word. */
@Component({
  selector: 'app-line-field',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let f = field();
    <div class="field">
      <div class="field-l">
        <label [attr.for]="id()">{{ f.label }}</label>
        <span class="help" [id]="id() + '-help'">{{ f.help }}</span>
      </div>
      <div class="ctl">
        <input
          class="input" autocomplete="off" [id]="id()" [attr.maxlength]="f.max" [attr.placeholder]="f.placeholder ?? null"
          [value]="value()" [attr.aria-describedby]="id() + '-help'" [attr.aria-invalid]="error() ? true : null"
          (input)="draft.setLine(f.key, $any($event.target).value)" (keydown.enter)="draft.save()"
        />
        @if (error()) {<p class="bad" role="alert">{{ error() }}</p>}
        @if (f.standard && value().trim() !== f.standard) {
          <button type="button" class="quiet" (click)="draft.setLine(f.key, f.standard)">Go back to "{{ f.standard }}"</button>
        }
      </div>
    </div>
  `,
  styles: [ADMIN_STYLES, SECTION_STYLES],
})
export class LineFieldComponent {
  protected readonly draft = inject(SettingsDraft);
  readonly field = input.required<LineField>();
  protected readonly id = computed(() => `org-${this.field().key}`);
  protected readonly value = computed(() => this.draft.line(this.field().key));
  protected readonly error = computed(() => this.draft.errors()[this.field().key] ?? '');
}
