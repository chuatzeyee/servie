import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil } from '@ng-icons/lucide';

/** A name that is changed where it stands: the pencil makes it a field, Enter or leaving it saves, Escape puts it back. */
@Component({
  selector: 'app-inline-name',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucidePencil })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.small]': 'small()' },
  template: `
    @if (editing()) {
      <input #field class="input" maxlength="60" autocomplete="off" [attr.aria-label]="label()" [value]="name()"
        (keydown.enter)="finish(true, true)" (keydown.escape)="finish(false, true)" (blur)="finish(true)" />
    } @else {
      @if (small()) {<h3>{{ name() }}</h3>} @else {<h2 tabindex="-1">{{ name() }}</h2>}
      <button #pencil type="button" [attr.aria-label]="'Rename ' + name()" (click)="edit()"><ng-icon name="lucidePencil" size="15" aria-hidden="true" /></button>
    }
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 2px; min-width: 0; min-height: 40px; }
    h2, h3 { min-width: 0; margin: 0; color: var(--ink); font-size: calc(var(--t-h2) + 3px); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    h2:focus { outline: none; }
    h3 { font-size: 15px; }
    button { flex: none; display: grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink-3); cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .input { width: min(340px, 100%); height: 40px; padding-block: 0; }
    @media (hover: hover) { button:hover { background: var(--raise); color: var(--ink); } }
    @media (pointer: coarse) { button { width: 44px; height: 44px; } .input { height: 44px; } }
  `,
})
export class InlineNameComponent {
  readonly name = input.required<string>();
  /** What the field is called: "Profile name". */
  readonly label = input.required<string>();
  readonly small = input(false);
  /** The new name, tidied; never empty and never the same. */
  readonly renamed = output<string>();

  protected readonly editing = signal(false);
  private readonly injector = inject(Injector);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly pencil = viewChild<ElementRef<HTMLButtonElement>>('pencil');

  protected edit(): void {
    this.editing.set(true);
    afterNextRender(() => this.field()?.nativeElement.select(), { injector: this.injector });
  }

  protected finish(save: boolean, byKey = false): void {
    if (!this.editing()) return; // the field also loses the focus as it goes
    const typed = (this.field()?.nativeElement.value ?? '').trim().replace(/\s+/g, ' ');
    this.editing.set(false);
    if (byKey) afterNextRender(() => this.pencil()?.nativeElement.focus(), { injector: this.injector });
    if (save && typed && typed !== this.name()) this.renamed.emit(typed);
  }
}
