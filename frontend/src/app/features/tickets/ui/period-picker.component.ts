import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCalendar, lucideChevronLeft, lucideChevronRight, lucideTriangleAlert } from '@ng-icons/lucide';
import {
  DateRange,
  PresetKey,
  isIsoDate,
  presetFor,
  presets,
  rangeLabel,
  resolvePreset,
  splitRangeLabel,
  stepRange,
  toIso,
} from '../state/period';
import { COMPACT_QUERY, DUR, PHONE_QUERY, mediaSignal, prefersReducedMotion } from './motion';
import { SheetComponent } from './sheet.component';

/** A label with more letters than this goes on two lines: its column does not grow, so nothing beside it moves. */
const LONG = 30;
const POP_EXIT_MS = DUR[1]; // .pop.out runs for var(--dur-1)

/**
 * Joined period control: previous step, current period (opens presets and a custom range), next step.
 * Desktop opens a popover; phones open a bottom sheet and show the label on two lines.
 * Presentational: emits the chosen range; the custom range applies only on confirm.
 */
@Component({
  selector: 'app-period-picker',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet, SheetComponent],
  providers: [provideIcons({ lucideCalendar, lucideChevronLeft, lucideChevronRight, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:click)': 'onDocumentClick($event)',
    '(keydown.escape)': 'close(true)',
  },
  template: `
    <div class="pp">
      <button type="button" class="step" (click)="step(-1)" [disabled]="openEnded()" aria-label="Previous period">
        <ng-icon name="lucideChevronLeft" size="16" />
      </button>
      <button
        type="button"
        class="current"
        (click)="toggleOpen()"
        aria-haspopup="dialog"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="'Period: ' + label() + '. Choose period'"
        [title]="behind() ? 'Last week is not covered by the data yet' : 'Choose period'"
      >
        <ng-icon class="cal" name="lucideCalendar" size="15" />
        @if ((compact() || label().length > LONG) && parts().detail) {
          <span class="stack"><span class="label">{{ parts().lead }}</span><span class="detail">{{ detail() }}</span></span>
        } @else {
          <span class="label">{{ label() }}</span>
        }
        @if (behind()) {
          <ng-icon class="warn" name="lucideTriangleAlert" size="14" aria-label="Last week not covered" />
        }
      </button>
      <button type="button" class="step" (click)="step(1)" [disabled]="openEnded() || nextIsFuture()" aria-label="Next period">
        <ng-icon name="lucideChevronRight" size="16" />
      </button>

      @if (!phone() && (open() || closing())) {
        <div class="pop" [class.out]="closing()" role="dialog" aria-label="Choose period">
          <ng-container [ngTemplateOutlet]="panel" />
        </div>
      }
    </div>
    @if (phone()) {
      <tk-sheet title="Period" [open]="open()" (closed)="close(true)">
        <ng-container [ngTemplateOutlet]="panel" />
      </tk-sheet>
    }

    <ng-template #panel>
      @if (behind()) {
        <p class="note">
          The data doesn't cover last week yet, so this shows the latest week with data.
          <button type="button" class="link" (click)="pick('last-week')">Show last week anyway</button>
        </p>
      }
      <ul class="presets">
        @for (p of presets(); track p.key) {
          <li>
            <button type="button" class="preset" [attr.aria-pressed]="preset() === p.key || (p.key === 'custom' && customOpen())" (click)="pick(p.key)">
              {{ p.label }}
            </button>
          </li>
        }
      </ul>
      @if (customOpen()) {
        <form class="custom" (submit)="applyCustom($event)">
          <p class="chosen">{{ customLabel() }}</p>
          <label>
            <span class="field-label">From</span>
            <input type="date" class="date" [value]="customFrom()" [max]="todayIso()" (input)="customFrom.set(value($event))" />
          </label>
          <label>
            <span class="field-label">To</span>
            <input type="date" class="date" [value]="customTo()" [max]="todayIso()" (input)="customTo.set(value($event))" />
          </label>
          <button type="submit" class="btn btn-primary apply" [disabled]="!customValid()">Apply</button>
        </form>
      }
    </ng-template>
  `,
  styles: `
    :host { position: relative; display: inline-flex; min-width: 0; }
    /* one joined control: step | current | step, hairline dividers, a single outline */
    .pp {
      display: flex; align-items: stretch; width: 100%; height: var(--ta-ctl-h); border: 1px solid var(--line);
      border-radius: var(--ta-ctl-r); background: var(--raise); box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out);
    }
    button { font: inherit; color: inherit; cursor: pointer; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* one moulded key with three press zones: each zone sinks in on its own */
    .step, .current {
      display: inline-flex; align-items: center; gap: var(--s1); border: 0; background: transparent; color: var(--ink);
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .step ng-icon, .current ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .step { flex: none; width: 32px; justify-content: center; color: var(--ink-3); }
    .step:first-child { border-radius: var(--ta-ctl-r) 0 0 var(--ta-ctl-r); border-right: 1px solid var(--line); }
    .step:last-of-type { border-radius: 0 var(--ta-ctl-r) var(--ta-ctl-r) 0; border-left: 1px solid var(--line); }
    .step:active:not(:disabled), .current:active { background: var(--well); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .step:active:not(:disabled) ng-icon { transform: scale(0.9); }
    .step:disabled { opacity: 0.4; cursor: not-allowed; }
    .current { flex: 1 1 auto; justify-content: center; min-width: 0; overflow: hidden; padding: 0 var(--s3); font-size: var(--t-small); white-space: nowrap; }
    .current ng-icon { color: var(--ink-3); flex: none; }
    .current[aria-expanded='true'] { background: var(--well); box-shadow: var(--neu-pressed), inset 0 0 0 1px var(--ring); }
    .label { font-family: var(--font-ui); font-size: var(--t-small); font-weight: 600; font-variant-numeric: tabular-nums; }
    .stack { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; line-height: 1.2; }
    .detail { color: var(--ink-2); font-size: 12px; overflow: hidden; max-width: 100%; }
    .stack .label { line-height: 1.25; }
    .warn { color: var(--warn); }
    .pop {
      position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; width: 360px; max-width: calc(100vw - 28px);
      padding: var(--s2); border-radius: var(--r2); border: 1px solid var(--line-strong);
      background: var(--raise); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
      transform-origin: top left; animation: pop-in var(--dur-1) var(--ease-out) backwards;
    }
    .pop.out { animation: pop-out var(--dur-1) var(--ease-in-out) both; pointer-events: none; }
    @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    @keyframes pop-out { to { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    .note { margin: 0 0 var(--s2); padding: var(--s2); border-radius: var(--r1); background: var(--amber-tint);
      color: var(--ink-2); font-size: var(--t-small); line-height: 1.45; }
    .link { display: block; margin-top: 4px; padding: 0; border: 0; background: none; color: var(--duty-hover); font-weight: 600; }
    .presets { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
    .preset {
      width: 100%; text-align: left; padding: 7px 10px; border: 0; border-radius: 6px;
      background: transparent; color: var(--ink-2); font-size: var(--t-small);
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .preset:active { background: var(--panel); box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    /* the chosen preset is latched down */
    .preset[aria-pressed='true'] { background: var(--duty-tint); box-shadow: var(--neu-latched); color: var(--ink); font-weight: 600; }
    .custom { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); margin-top: var(--s2);
      padding-top: var(--s2); border-top: 1px solid var(--line); }
    .chosen { grid-column: 1 / -1; margin: 0; color: var(--ink); font-size: var(--t-small); font-weight: 600; }
    .field-label { display: block; font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em;
      text-transform: uppercase; color: var(--ink-3); margin-bottom: 4px; }
    .date { width: 100%; height: var(--ta-ctl-h); padding: 0 8px; border-radius: var(--ta-ctl-r); border: 1px solid var(--line); background: var(--well);
      color: var(--ink); font: inherit; font-size: var(--t-small); color-scheme: dark;
      box-shadow: var(--neu-inset); transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out); }
    .date:focus { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .apply { grid-column: 1 / -1; }
    @media (hover: hover) {
      .pp:hover { border-color: var(--line-strong); }
      .step:hover:not(:disabled), .current:hover { background: var(--panel); color: var(--ink); }
      .step:first-child:hover:not(:disabled) ng-icon { transform: translateX(-2px); }
      .step:last-of-type:hover:not(:disabled) ng-icon { transform: translateX(2px); }
      .step:active:hover:not(:disabled) ng-icon { transform: scale(0.9); }
      .current:hover .cal { transform: scale(1.1); }
      .step:active:not(:disabled), .current:active { background: var(--well); }
      .current[aria-expanded='true']:hover { background: var(--well); }
      .preset:hover:not([aria-pressed='true']) { background: var(--panel); color: var(--ink); }
    }
    @media (pointer: coarse) {
      .step { width: 44px; }
      .preset { min-height: 44px; padding: 0 var(--s3); }
    }
    @media (max-width: 1000px) {
      .date { font-size: 16px; height: 44px; }
    }
    @media (max-width: 600px) {
      .pp { height: 48px; }
      .presets { gap: 6px; }
      .preset { border: 1px solid var(--line); background: var(--panel); box-shadow: var(--neu-key); }
      .preset[aria-pressed='true'] { background: var(--duty-tint); box-shadow: var(--neu-latched); }
      .custom { margin-top: var(--s3); padding-top: var(--s3); }
      .apply { height: 44px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .pop { animation: none; }
      .pop.out { animation: pop-out 1ms both; }
    }
  `,
})
export class PeriodPickerComponent {
  readonly range = input.required<DateRange>();
  readonly today = input.required<Date>();
  readonly dataThrough = input<string | null>(null);
  /** The month the financial year starts, 1 to 12. */
  readonly fyMonth = input.required<number>();
  readonly rangeChange = output<DateRange>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly presets = computed(() => presets(this.fyMonth()));
  protected readonly open = signal(false);
  /** The popover is playing its exit animation. */
  protected readonly closing = signal(false);
  protected readonly phone = mediaSignal(PHONE_QUERY);
  protected readonly compact = mediaSignal(COMPACT_QUERY);
  protected readonly LONG = LONG;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  protected readonly customOpen = signal(false);
  protected readonly customFrom = signal('');
  protected readonly customTo = signal('');

  protected readonly label = computed(() => rangeLabel(this.range()));
  protected readonly parts = computed(() => splitRangeLabel(this.label()));
  /** Phones drop the year from the second line (the week number already places it); the full label is in the aria-label. */
  protected readonly detail = computed(() => (this.phone() ? this.parts().detail.replace(/ \d{4}$/, '') : this.parts().detail));
  protected readonly customLabel = computed(() =>
    this.customValid() ? rangeLabel({ from: this.customFrom(), to: this.customTo() }) : 'Pick a start and an end date',
  );
  protected readonly preset = computed(() => presetFor(this.range(), this.today(), this.dataThrough(), this.fyMonth()));
  protected readonly todayIso = computed(() => toIso(this.today()));
  protected readonly openEnded = computed(() => !this.range().from || !this.range().to);
  protected readonly nextIsFuture = computed(() => stepRange(this.range(), 1).from > this.todayIso());
  /** Showing the latest week with data because last calendar week is not covered. */
  protected readonly behind = computed(() => this.preset() === 'latest-week');
  protected readonly customValid = computed(() => {
    const from = this.customFrom();
    const to = this.customTo();
    return isIsoDate(from) && isIsoDate(to) && from <= to;
  });

  protected toggleOpen(): void {
    if (this.open()) {
      this.close(false);
      return;
    }
    this.customFrom.set(this.range().from);
    this.customTo.set(this.range().to);
    this.customOpen.set(this.preset() === 'custom');
    this.stopClosing();
    this.open.set(true);
  }

  protected pick(key: PresetKey): void {
    if (key === 'custom') {
      this.customOpen.set(true);
      return;
    }
    this.emit(resolvePreset(key, this.today(), this.dataThrough(), this.fyMonth()));
  }

  protected step(dir: -1 | 1): void {
    this.rangeChange.emit(stepRange(this.range(), dir));
  }

  protected applyCustom(event: Event): void {
    event.preventDefault();
    if (this.customValid()) this.emit({ from: this.customFrom(), to: this.customTo() });
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected close(refocus: boolean): void {
    if (!this.open()) return;
    this.dismiss();
    if (refocus) this.host.nativeElement.querySelector<HTMLButtonElement>('.current')?.focus({ preventScroll: true });
  }

  protected onDocumentClick(event: MouseEvent): void {
    // the phone sheet closes through its own scrim
    if (this.phone() || !this.open()) return;
    if (!this.host.nativeElement.contains(event.target as Node)) this.close(false);
  }

  private emit(range: DateRange): void {
    this.dismiss();
    this.rangeChange.emit(range);
  }

  /** Close with the popover's exit animation (the phone sheet animates itself). */
  private dismiss(): void {
    this.open.set(false);
    if (this.phone() || prefersReducedMotion()) return;
    this.stopClosing();
    this.closing.set(true);
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.closing.set(false);
    }, POP_EXIT_MS);
  }

  private stopClosing(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    this.closing.set(false);
  }
}
