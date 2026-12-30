import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ImportSystem } from '../models';

const PLACES = 13; // twelve systems and the wide one

/** The ticket systems an export can come from. Each logo stands beside its product's name, on a plate that is
 * white in both themes because the marks are drawn for a light ground (NOTICE.md). Any other system comes last,
 * in a row of its own. The two icons are Lucide's, drawn here: with ng-icon in the tiles, TicketImport's
 * move to the next step came too late (its spec shows it). */
@Component({
  selector: 'app-system-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid" role="group" aria-label="Ticket system">
      @if (waiting()) {
        @for (_ of places; track $index) {<span class="skeleton place" [class.other]="$last" aria-hidden="true"></span>}
      }
      @for (s of systems(); track s.key) {
        <button type="button" [class.other]="s.key === 'other'" [attr.aria-pressed]="s.key === selected()" (click)="picked.emit(s.key)">
          @if (s.logo) {
            <span class="plate"><img [src]="'systems/' + s.logo" alt="" width="28" height="28" /></span>
          } @else if (s.key === 'other') {
            <span class="plate drawn" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M8 13h2" /><path d="M14 13h2" /><path d="M8 17h2" /><path d="M14 17h2" /></svg>
            </span>
          } @else {
            <span class="plate drawn" aria-hidden="true">{{ s.name.charAt(0) }}</span>
          }
          <span class="name">{{ s.name }}</span>
          <svg class="tick" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
        </button>
      }
    </div>
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    /* one to four columns: the twelve named systems fill their rows in each */
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 1fr; gap: var(--s2); }
    button {
      display: flex; align-items: center; gap: var(--s3); min-width: 0; min-height: 60px; padding: var(--s2) var(--s3); border: 1px solid var(--line);
      border-radius: var(--r2); background: var(--panel); color: var(--ink); font: inherit; font-weight: 500; line-height: 1.3; text-align: left; cursor: pointer;
      transition: border-color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out);
    }
    .place { min-height: 60px; border-radius: var(--r2); }
    .other { grid-column: 1 / -1; }
    .plate { flex: none; display: grid; place-items: center; box-sizing: border-box; width: 38px; height: 38px; border: 1px solid var(--line); border-radius: var(--r1); background: #fff; }
    .plate img { display: block; width: 28px; height: 28px; object-fit: contain; }
    .drawn { background: var(--duty-tint); color: var(--duty); font-weight: 600; }
    .name { flex: 1; min-width: 0; overflow-wrap: break-word; text-wrap: balance; }
    .tick { flex: none; color: var(--duty); visibility: hidden; } /* its place is kept, so that no name moves */
    [aria-pressed='true'] .tick { visibility: visible; }
    @container (min-width: 600px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @container (min-width: 920px) { .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @container (max-width: 440px) {
      .grid { grid-template-columns: minmax(0, 1fr); grid-auto-rows: 52px; gap: var(--s1); }
      button, .place { min-height: 0; padding-block: 0; }
    }
    @media (hover: hover) { button:hover { border-color: var(--line-strong); } }
    button[aria-pressed='true'] { border-color: var(--duty); background: var(--duty-tint); box-shadow: inset 0 0 0 1px var(--duty); }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  `,
})
export class SystemPickerComponent {
  readonly systems = input.required<ImportSystem[]>();
  /** The list is on its way: its places are held, so that nothing below moves when it comes. */
  readonly waiting = input(false);
  readonly selected = input<string | null>(null);
  readonly picked = output<string>();
  protected readonly places = Array(PLACES);
}
