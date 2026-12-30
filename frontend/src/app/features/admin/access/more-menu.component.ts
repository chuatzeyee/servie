import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideEllipsis } from '@ng-icons/lucide';
import { MENU_MOTION } from '../../shared/open-motion';
import { initialsOf } from './access-model';

export interface MenuItem {
  readonly key: string;
  readonly label: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

const EDGE = 12;
const GAP = 6;

/** The rarer acts of a row or a card, behind three dots, or behind a person's name when `person` is given. The browser's own
 *  popover: a press outside or Escape closes it, and the focus goes back to the button. */
@Component({
  selector: 'app-more-menu',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideEllipsis })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'close()' },
  template: `
    <button #button type="button" [class]="person() ? 'person' : 'icon-btn'" aria-haspopup="menu" [attr.aria-expanded]="open()" [attr.aria-label]="label()">
      @if (person(); as name) {
        <span class="face" aria-hidden="true">{{ initials(name) }}</span><span class="name">{{ name }}</span><ng-icon name="lucideChevronDown" size="14" aria-hidden="true" />
      } @else {
        <ng-icon name="lucideEllipsis" size="18" aria-hidden="true" />
      }
    </button>
    <div #menu popover="auto" role="menu" class="menu" [attr.aria-label]="label()" (beforetoggle)="place($event)" (toggle)="shown($event)" (keydown)="key($event)"
      (transitionend)="drawn.set(open())">
      @if (drawn()) {
        @for (i of items(); track i.key) {
          <button type="button" role="menuitem" tabindex="-1" [class.danger]="i.danger" [disabled]="i.disabled" (click)="pick(i)">{{ i.label }}</button>
        }
      }
    </div>
  `,
  styles: [MENU_MOTION, `
    :host { display: inline-flex; min-width: 0; max-width: 100%; }
    .person {
      display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-height: 36px; padding: 3px 10px 3px 4px;
      border: 1px solid var(--line-strong); border-radius: 999px; background: var(--panel); color: var(--ink); font: inherit; font-size: 14px; text-align: left; cursor: pointer;
    }
    .face { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--duty-tint); color: var(--duty); font-size: 11.5px; font-weight: 600; }
    .name { min-width: 0; overflow-wrap: anywhere; line-height: 1.25; }
    .person ng-icon { flex: none; color: var(--ink-3); }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .menu {
      position: fixed; inset: auto; margin: 0; width: max-content; min-width: 190px; max-width: min(320px, calc(100vw - 24px)); padding: var(--s1); overflow-y: auto;
      overscroll-behavior: contain; border: 1px solid var(--line-strong); border-radius: var(--r3); background: var(--raise); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);
    }
    .menu button {
      display: block; width: 100%; min-height: 40px; padding: 8px var(--s3); border: 0; border-radius: var(--r1); background: none;
      color: var(--ink); font: inherit; font-size: 15px; line-height: 1.35; text-align: left; overflow-wrap: anywhere; cursor: pointer;
    }
    .menu button:focus-visible { outline-offset: -2px; }
    .menu button:disabled { color: var(--ink-3); cursor: default; opacity: 0.6; }
    .menu .danger { color: var(--danger); }
    @media (hover: hover) {
      .person:hover { background: var(--raise); }
      .menu button:hover:not(:disabled) { background: var(--panel); }
    }
    @media (pointer: coarse) { .icon-btn { width: 44px; height: 44px; } .person, .menu button { min-height: 44px; } }
  `],
})
export class MoreMenuComponent {
  readonly label = input.required<string>();
  readonly items = input.required<readonly MenuItem[]>();
  /** A person's name: the button shows it, with the initials. */
  readonly person = input('');
  readonly picked = output<string>();

  protected readonly open = signal(false);
  /** The entries stay until the menu has faded out. */
  protected readonly drawn = signal(false);
  protected readonly initials = initialsOf;
  private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>('button');
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');

  constructor() {
    // the browser then knows the pair, and a press on the button closes an open menu instead of opening it again
    afterNextRender(() => (this.button().nativeElement.popoverTargetElement = this.menu().nativeElement));
    inject(DestroyRef).onDestroy(() => removeEventListener('scroll', this.scrolled, true));
  }

  /** The menu does not travel with the page, whichever part of it scrolls. */
  private readonly scrolled = (event: Event): void => {
    if (event.target !== this.menu().nativeElement) this.close();
  };

  protected place(event: Event): void {
    const opens = (event as ToggleEvent).newState === 'open';
    this.open.set(opens);
    if (!opens) return removeEventListener('scroll', this.scrolled, true);
    this.drawn.set(true);
    addEventListener('scroll', this.scrolled, true);
    const at = this.button().nativeElement.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const above = at.bottom > clientHeight * 0.6;
    const toLeft = at.left + at.width / 2 > clientWidth / 2;
    const { style } = this.menu().nativeElement;
    style.setProperty('--pop-dy', above ? '4px' : '-4px');
    Object.assign(style, {
      transformOrigin: `${above ? 'bottom' : 'top'} ${toLeft ? 'right' : 'left'}`,
      top: above ? 'auto' : `${at.bottom + GAP}px`,
      bottom: above ? `${clientHeight - at.top + GAP}px` : 'auto',
      left: toLeft ? 'auto' : `${Math.max(EDGE, at.left)}px`,
      right: toLeft ? `${Math.max(EDGE, clientWidth - at.right)}px` : 'auto',
      maxHeight: `${(above ? at.top : clientHeight - at.bottom) - GAP - EDGE}px`,
    });
  }

  protected shown(event: Event): void {
    if ((event as ToggleEvent).newState === 'open') this.entries()[0]?.focus({ preventScroll: true });
  }

  protected key(event: KeyboardEvent): void {
    const entries = this.entries();
    const at = entries.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: entries.length - 1 }[event.key];
    if (event.key === 'Tab') this.close();
    if (to === undefined || !entries.length) return;
    event.preventDefault();
    entries[(to + entries.length) % entries.length].focus();
  }

  protected pick(item: MenuItem): void {
    this.close();
    this.button().nativeElement.focus({ preventScroll: true });
    this.picked.emit(item.key);
  }

  protected close(): void {
    if (this.open()) this.menu().nativeElement.hidePopover();
  }

  private entries(): HTMLButtonElement[] {
    return Array.from(this.menu().nativeElement.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  }
}
