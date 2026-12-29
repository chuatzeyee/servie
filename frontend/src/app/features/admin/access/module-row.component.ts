import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { NAV_ICONS } from '../../../layout/nav-items';
import { Choice, ModuleView } from './access-model';
import { LevelPickComponent } from './level-pick.component';

/** One module: what it is, the level it is given and, where it has one, whose work it shows. What stands inside the
 *  element goes under the description: what changed, or how it differs from the profile. */
@Component({
  selector: 'app-module-row',
  standalone: true,
  imports: [NgIcon, LevelPickComponent],
  providers: [provideIcons(NAV_ICONS)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.marked]': 'marked()', '[class.shut]': 'shut()', '[attr.data-module]': 'module().key' },
  template: `
    <span class="icon" aria-hidden="true"><ng-icon [name]="module().icon" size="18" /></span>
    <div class="what">
      <h4>{{ module().name }}</h4>
      @if (module().about) {<p>{{ module().about }}</p>}
      <ng-content />
    </div>
    <div class="set">
      <app-level-pick [label]="module().name" [options]="levels()" [value]="level()" [disabled]="disabled()" (picked)="levelPicked.emit($event)" />
      @if (scopes().length) {
        <label class="sees">
          <span>Sees</span>
          <select class="input scope-sel" [disabled]="disabled()" [attr.aria-label]="'Whose ' + module().name.toLowerCase() + ' they see'" (change)="scopePicked.emit($any($event.target).value)">
            @for (s of scopes(); track s.value) {<option [value]="s.value" [selected]="s.value === scope()">{{ s.label }}</option>}
          </select>
        </label>
      }
    </div>
  `,
  styles: `
    :host {
      display: grid; grid-template-columns: 38px minmax(0, 1fr) minmax(0, 352px); align-items: center; gap: var(--s2) var(--s3);
      padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft);
    }
    :host(.marked) { background: var(--duty-tint); }
    .icon { display: grid; place-items: center; width: 38px; height: 38px; border: 1px solid var(--line); border-radius: var(--r2); color: var(--ink-2); }
    :host(.shut) .icon { border-style: dashed; color: var(--ink-3); }
    h4 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.35; }
    :host(.shut) h4 { color: var(--ink-3); }
    p { margin: 1px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.4; text-wrap: pretty; }
    .set { display: grid; gap: var(--s2); min-width: 0; }
    .sees { display: flex; align-items: center; gap: var(--s2); color: var(--ink-3); font-size: 14px; }
    .sees .input { flex: 1; min-width: 0; height: 36px; padding-block: 0; font-size: 14.5px; }
    @media (max-width: 720px) {
      :host { grid-template-columns: 38px minmax(0, 1fr); padding: var(--s3); }
      .set { grid-column: 1 / -1; }
    }
    @media (max-width: 720px), (pointer: coarse) { .sees .input { height: 44px; font-size: 16px; } }
  `,
})
export class ModuleRowComponent {
  readonly module = input.required<ModuleView>();
  readonly levels = input.required<readonly Choice[]>();
  readonly level = input.required<string>();
  /** Empty where the module has no scope, or nobody could make use of one. */
  readonly scopes = input<readonly Choice[]>([]);
  readonly scope = input<string>('');
  readonly marked = input(false);
  /** Closed to whoever has this: said quietly. */
  readonly shut = input(false);
  readonly disabled = input(false);
  readonly levelPicked = output<string>();
  readonly scopePicked = output<string>();
}
