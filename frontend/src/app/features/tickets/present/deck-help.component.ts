import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, output, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';

interface Shortcut {
  keys: string[];
  action: string;
}

const SHORTCUTS: readonly Shortcut[] = [
  { keys: ['Right arrow', 'Space', 'PgDn'], action: 'Next slide' },
  { keys: ['Left arrow', 'PgUp'], action: 'Previous slide' },
  { keys: ['Home', 'End'], action: 'First or last slide' },
  { keys: ['1 to 9'], action: 'Jump to a slide' },
  { keys: ['Click'], action: 'Next slide (Shift-click or right-click: back)' },
  { keys: ['Tab', 'Enter'], action: 'Drill into a bar' },
  { keys: ['Esc', 'Backspace'], action: 'Leave the drill-down' },
  { keys: ['F'], action: 'Full screen' },
  { keys: ['B'], action: 'Blank the screen' },
  { keys: ['N'], action: 'Show or hide alerts and unclassified' },
  { keys: ['T'], action: 'Dark or light theme' },
  { keys: ['D'], action: 'Ticket text in drill-downs' },
  { keys: ['?'], action: 'This help' },
  { keys: ['Esc'], action: 'Close help, then the drill-down, then the deck' },
];

/** Keyboard reference overlay. The deck closes it on Esc or ?; focus starts on the close button. */
@Component({
  selector: 'app-deck-help',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // the close button is the only control, so Tab stays on it (focus trap)
  host: { '(click)': 'onBackdrop($event)', '(keydown.tab)': '$event.preventDefault()', '(keydown.shift.tab)': '$event.preventDefault()' },
  template: `
    <section class="panel" role="dialog" aria-modal="true" aria-labelledby="deck-help-title">
      <header>
        <h2 id="deck-help-title">Keyboard shortcuts</h2>
        <button #close type="button" class="close" aria-label="Close keyboard shortcuts" (click)="closed.emit()">
          <ng-icon name="lucideX" size="20" />
        </button>
      </header>
      <dl>
        @for (s of shortcuts; track s.action) {
          <div class="row">
            <dt>@for (k of s.keys; track k) {<kbd>{{ k }}</kbd>}</dt>
            <dd>{{ s.action }}</dd>
          </div>
        }
      </dl>
    </section>
  `,
  styles: `
    :host {
      position: absolute; inset: 0; z-index: 30; display: grid; place-items: center; padding: var(--s5);
      background: var(--deck-scrim);
    }
    .panel {
      width: min(720px, 100%); max-height: 100%; overflow: auto; padding: var(--s5);
      background: var(--popover); border: 1px solid var(--line-strong); border-radius: var(--r3);
      box-shadow: var(--deck-shadow);
    }
    header { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--s3); }
    h2 { margin: 0; font-size: 22px; font-weight: 650; color: var(--ink); }
    .close {
      display: inline-grid; place-items: center; width: 40px; height: 40px; border: 0; border-radius: 999px;
      background: transparent; color: var(--ink-2); cursor: pointer;
    }
    @media (hover: hover) { .close:hover { background: var(--raise); color: var(--ink); } }
    .close:focus-visible { outline: 2px solid var(--duty); outline-offset: 1px; }
    dl { display: grid; grid-template-columns: 1fr 1fr; gap: 2px var(--s5); margin: 0; }
    .row { display: grid; grid-template-columns: 9.5em 1fr; align-items: baseline; gap: var(--s2); padding: 8px 0; border-bottom: 1px solid var(--line); }
    dt { display: flex; flex-wrap: wrap; gap: 4px; }
    dd { margin: 0; color: var(--ink-2); font-size: 15px; line-height: 1.35; }
    kbd {
      min-width: 1.9em; padding: 2px 7px; text-align: center; border-radius: 6px;
      background: var(--raise); border: 1px solid var(--line-strong); color: var(--ink);
      font-family: var(--font-mono); font-size: 13px;
    }
    @media (max-width: 900px) { dl { grid-template-columns: 1fr; } }
  `,
})
export class DeckHelpComponent {
  readonly closed = output<void>();
  protected readonly shortcuts = SHORTCUTS;
  private readonly closeButton = viewChild.required<ElementRef<HTMLButtonElement>>('close');

  constructor() {
    afterNextRender(() => this.closeButton().nativeElement.focus());
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closed.emit();
  }
}
