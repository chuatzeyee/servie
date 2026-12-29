import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Choice } from './access-model';

let nextId = 0;

/** One level of several, as a segmented control of radio buttons: the arrow keys move between them. The chosen level
 *  shows in its place, its weight and its tint, which grows with what it allows. */
@Component({
  selector: 'app-level-pick',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pick" role="radiogroup" [attr.aria-label]="label()">
      @for (o of options(); track o.value) {
        <label [class.on]="o.value === value()" [attr.data-level]="o.value || 'same'">
          <input type="radio" [name]="name" [value]="o.value" [checked]="o.value === value()" [disabled]="disabled()" (change)="picked.emit(o.value)" />
          {{ o.label }}
        </label>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .pick {
      display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; padding: 2px;
      border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--well);
    }
    label {
      position: relative; display: grid; place-items: center; min-height: 34px; border-radius: 7px;
      color: var(--ink-3); font-size: 14px; font-weight: 500; white-space: nowrap; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
    }
    input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
    label:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: 1px; }
    label:has(:disabled) { cursor: progress; }
    .on { background: var(--raise); box-shadow: 0 0 0 1px var(--line-strong); color: var(--ink-2); font-weight: 600; }
    .on[data-level='view'] { color: var(--ink); }
    .on[data-level='edit'] { background: var(--duty-tint); box-shadow: 0 0 0 1px var(--duty-edge); color: var(--ink); }
    .on[data-level='manage'] { background: color-mix(in srgb, var(--duty) 24%, var(--well)); box-shadow: 0 0 0 1px var(--duty); color: var(--ink); font-weight: 700; }
    @media (hover: hover) { label:not(.on):hover { color: var(--ink); } }
    @media (max-width: 720px), (pointer: coarse) { label { min-height: 44px; } }
  `,
})
export class LevelPickComponent {
  readonly label = input.required<string>();
  readonly options = input.required<readonly Choice[]>();
  readonly value = input.required<string>();
  readonly disabled = input(false);
  readonly picked = output<string>();
  protected readonly name = `level-${nextId++}`;
}
