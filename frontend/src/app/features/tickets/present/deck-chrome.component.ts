import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronLeft,
  lucideChevronRight,
  lucideEye,
  lucideEyeOff,
  lucideKeyboard,
  lucideMaximize,
  lucideMinimize,
  lucideMoon,
  lucideSun,
  lucideTextQuote,
  lucideX,
} from '@ng-icons/lucide';
import { Noise } from '../models';
import { fmtInt } from '../ui/chart-math';
import { SlideDef } from './deck-model';

export type DeckTheme = 'dark' | 'light';
export type ChromeCommand = 'noise' | 'theme' | 'text' | 'fullscreen' | 'help' | 'exit';

export function isTheme(v: unknown): v is DeckTheme {
  return v === 'dark' || v === 'light';
}

/**
 * Deck chrome: labelled progress segments (top) and the control pill docked in the footer row (bottom right).
 * The deck fades it out after a short idle, leaving the slide count; it stays while focused or hovered.
 * On phones the progress becomes story-style tracks, options and close sit top right, and the pill is centred.
 */
@Component({
  selector: 'app-deck-chrome',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    provideIcons({
      lucideChevronLeft, lucideChevronRight, lucideEye, lucideEyeOff, lucideKeyboard, lucideMaximize,
      lucideMinimize, lucideMoon, lucideSun, lucideTextQuote, lucideX,
    }),
  ],
  host: {
    '[class.hidden]': '!visible()', '[class.compact]': 'compact()', '[class.coarse]': 'coarse()',
    '(pointerenter)': 'hold.emit(true)', '(pointerleave)': 'hold.emit(false)',
  },
  template: `
    <nav class="progress part" aria-label="Slides">
      @for (s of slides(); track s.id; let i = $index) {
        <button type="button" class="seg" [class.done]="i < index()" [class.current]="i === index()"
          [attr.aria-current]="i === index() ? 'step' : null" [attr.aria-label]="s.n + '. ' + s.title"
          (click)="go.emit(i)">
          <span class="track" aria-hidden="true"></span>
          <span class="lbl" aria-hidden="true">{{ s.title }}</span>
        </button>
      }
    </nav>

    <ng-template #tools>
      <button type="button" class="icon" role="switch" [attr.aria-checked]="noise() === 'hide'"
        [attr.aria-label]="noiseLabel()" [title]="noise() === 'hide' ? 'Alerts and unclassified hidden (N)' : 'Alerts and unclassified shown (N)'"
        (click)="command.emit('noise')">
        <ng-icon [name]="noise() === 'hide' ? 'lucideEyeOff' : 'lucideEye'" size="18" />
      </button>
      @if (!compact() || drilled()) {
        <button type="button" class="icon" [class.on]="textOn()" [attr.aria-pressed]="textOn()"
          aria-label="Show ticket text in drill-downs (D)" title="Ticket text (D)" (click)="command.emit('text')">
          <ng-icon name="lucideTextQuote" size="18" />
        </button>
      }
      <button type="button" class="icon" [attr.aria-label]="theme() === 'dark' ? 'Switch to light theme (T)' : 'Switch to dark theme (T)'"
        [title]="theme() === 'dark' ? 'Light theme (T)' : 'Dark theme (T)'" (click)="command.emit('theme')">
        <ng-icon [name]="theme() === 'dark' ? 'lucideSun' : 'lucideMoon'" size="18" />
      </button>
      @if (!coarse()) {
        <button type="button" class="icon" [attr.aria-label]="fullscreen() ? 'Leave full screen (F)' : 'Full screen (F)'"
          [title]="fullscreen() ? 'Leave full screen (F)' : 'Full screen (F)'" (click)="command.emit('fullscreen')">
          <ng-icon [name]="fullscreen() ? 'lucideMinimize' : 'lucideMaximize'" size="18" />
        </button>
        <button type="button" class="icon" aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)" (click)="command.emit('help')">
          <ng-icon name="lucideKeyboard" size="18" />
        </button>
      }
    </ng-template>

    @if (compact()) {
      <div class="corner part" role="toolbar" aria-label="Presentation options">
        <ng-container [ngTemplateOutlet]="tools" />
        <button type="button" class="icon close" aria-label="Exit presentation" (click)="command.emit('exit')">
          <ng-icon name="lucideX" size="20" />
        </button>
      </div>
    }

    <div class="pill" role="toolbar" aria-label="Presentation controls">
      <button type="button" class="icon" aria-label="Previous slide" [disabled]="index() === 0 && !drilled()" (click)="step.emit(-1)">
        <ng-icon name="lucideChevronLeft" size="20" />
      </button>
      <span class="count" aria-hidden="true">{{ index() + 1 }} / {{ slides().length }}</span>
      <button type="button" class="icon" aria-label="Next slide" [disabled]="index() >= slides().length - 1 && !drilled()" (click)="step.emit(1)">
        <ng-icon name="lucideChevronRight" size="20" />
      </button>
      @if (!compact()) {
        <span class="rule" aria-hidden="true"></span>
        <ng-container [ngTemplateOutlet]="tools" />
        <button type="button" class="exit" (click)="command.emit('exit')"><ng-icon name="lucideX" size="18" /> Exit</button>
      }
    </div>
  `,
  styles: `
    :host { position: absolute; inset: 0; pointer-events: none; z-index: 10; --fade: var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .part, .pill { pointer-events: auto; transition: opacity var(--fade); }
    :host(.hidden) .part:not(:focus-within) { opacity: 0; pointer-events: none; }
    .progress {
      position: absolute; top: 0; left: 0; right: 0; display: flex; gap: 6px;
      padding: var(--s2) clamp(24px, 4vw, 64px) var(--s3);
      background: linear-gradient(var(--deck-scrim), transparent);
    }
    .seg {
      flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 6px 0;
      border: 0; background: none; color: var(--ink-3); font: inherit; text-align: left; cursor: pointer;
    }
    .track { position: relative; height: 4px; border-radius: 2px; overflow: hidden; background: var(--line-strong); }
    .track::after {
      content: ''; position: absolute; inset: 0; background: var(--duty); transform-origin: left center;
      transform: scaleX(0); transition: transform var(--fade), opacity var(--fade);
    }
    .seg.done .track::after { transform: none; opacity: 0.55; }
    .seg.current .track::after { transform: none; animation: seg-fill 300ms var(--ease-out, ease-out) both; }
    @keyframes seg-fill { from { transform: scaleX(0); } }
    .lbl {
      padding-right: 16px; font-size: 13px; font-weight: 600; letter-spacing: 0.01em; white-space: nowrap; overflow: hidden;
      mask-image: linear-gradient(90deg, #000 calc(100% - 16px), transparent);
    }
    .seg.current .lbl { color: var(--ink); }
    .seg:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; border-radius: 4px; }
    .pill {
      position: absolute; right: calc(clamp(40px, 6vw, 128px) - 12px); bottom: 7px;
      display: flex; align-items: center; gap: 2px; padding: 4px;
      background: var(--popover); border: 1px solid var(--line-strong); border-radius: 999px; box-shadow: var(--deck-shadow);
    }
    /* idle: the pill fades, uncovering the footer's own slide count beneath it */
    :host(.hidden) .pill:not(:focus-within) { opacity: 0; pointer-events: none; }
    .icon, .exit {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 40px;
      border: 0; border-radius: 999px; background: transparent; color: var(--ink-2); font: inherit; cursor: pointer;
      transition: background var(--dur-1, 140ms) var(--ease-out, ease-out), color var(--dur-1, 140ms) var(--ease-out, ease-out),
        transform var(--dur-1, 140ms) var(--ease-out, ease-out);
    }
    .icon { width: 40px; }
    .exit { padding: 0 16px 0 12px; font-size: 14px; font-weight: 600; color: var(--ink); }
    .icon:active:not(:disabled), .exit:active { transform: scale(0.94); background: var(--raise); transition-duration: 60ms; }
    .icon.on, .icon[aria-checked='true'] { color: var(--duty); }
    .icon:disabled { color: var(--ink-4); cursor: default; }
    .icon:focus-visible, .exit:focus-visible { outline: 2px solid var(--duty); outline-offset: 1px; }
    .count {
      min-width: 5ch; padding: 0 4px; text-align: center; color: var(--ink-2); white-space: nowrap;
      font-family: var(--font-mono); font-size: 14px; font-variant-numeric: tabular-nums;
    }
    .rule { width: 1px; height: 22px; margin: 0 6px; background: var(--line-strong); }
    @media (hover: hover) {
      .seg:hover .lbl { color: var(--ink-2); }
      .seg:hover:not(.done):not(.current) .track { background: var(--ink-3); }
      .icon:hover:not(:disabled), .exit:hover { background: var(--raise); color: var(--ink); }
    }
    @media (max-width: 1000px) { .lbl { display: none; } .progress { padding-bottom: var(--s2); } }
    :host(.coarse) .icon, :host(.coarse) .exit { height: 44px; }
    :host(.coarse) .icon { width: 44px; }
    :host(.coarse) .pill { bottom: 5px; }
    /* phone: story-style tracks, a corner with options and close, a centred pill for slides */
    :host(.compact) .progress {
      gap: 4px; padding: calc(8px + env(safe-area-inset-top)) 16px 0; background: none; pointer-events: none;
    }
    :host(.compact) .seg { padding: 0; pointer-events: none; }
    :host(.compact) .track { height: 3px; }
    .corner {
      position: absolute; top: calc(18px + env(safe-area-inset-top)); right: 8px;
      display: flex; align-items: center; gap: 0;
    }
    .close { color: var(--ink); }
    :host(.compact) .pill {
      right: auto; left: 50%; bottom: calc(12px + env(safe-area-inset-bottom)); transform: translateX(-50%);
      background: color-mix(in oklab, var(--popover) 92%, transparent); backdrop-filter: blur(12px);
    }
    :host(.compact) .count { min-width: 6ch; font-size: 15px; color: var(--ink); }
    /* phone: content scrolling under the corner and the pill fades out rather than colliding with them */
    :host(.compact)::before, :host(.compact)::after { content: ''; position: absolute; left: 0; right: 0; pointer-events: none; }
    :host(.compact)::before { top: 0; height: calc(68px + env(safe-area-inset-top)); background: linear-gradient(var(--void) 70%, transparent); }
    :host(.compact)::after { bottom: 0; height: calc(84px + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--void) 55%); }
    :host(.compact) .progress, :host(.compact) .corner, :host(.compact) .pill { z-index: 1; }
  `,
})
export class DeckChromeComponent {
  readonly slides = input.required<SlideDef[]>();
  readonly index = input.required<number>();
  readonly visible = input(true);
  readonly drilled = input(false);
  readonly theme = input<DeckTheme>('dark');
  readonly noise = input<Noise>('hide');
  readonly noiseCount = input<number | null>(null);
  readonly textOn = input(false);
  readonly fullscreen = input(false);
  /** Phone layout: story-style progress, a corner close and a centred pill. */
  readonly compact = input(false);
  /** Touch screen: no keyboard or full-screen buttons, 44px targets. */
  readonly coarse = input(false);

  readonly go = output<number>();
  readonly step = output<-1 | 1>();
  readonly command = output<ChromeCommand>();
  /** True while the pointer rests on the chrome, so the deck keeps it visible. */
  readonly hold = output<boolean>();

  protected readonly noiseLabel = computed(() => {
    const n = this.noiseCount();
    return `Hide alerts and unclassified${n ? ` (${fmtInt(n)} tickets)` : ''} (N)`;
  });
}
