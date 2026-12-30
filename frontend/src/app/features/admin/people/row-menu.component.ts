import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnDestroy, inject, input, output, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideEllipsisVertical } from '@ng-icons/lucide';
import { MENU_MOTION } from '../../shared/open-motion';

export interface MenuItem {
  readonly key: string;
  readonly label: string;
  /** The name of an icon that the page provides. */
  readonly icon?: string;
  readonly danger?: boolean;
}

const GAP = 6;
const EDGE = 8;

/** A button and its menu: three dots, or `text`. The menu is in the browser's top layer, so no card cuts it off. */
@Component({
  selector: 'app-row-menu',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideEllipsisVertical })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button #trigger type="button" [class]="text() ? 'btn' : 'icon-btn dots'" aria-haspopup="menu" [attr.aria-expanded]="open()"
      [attr.aria-label]="text() ? null : label()" [disabled]="disabled()"
      (pointerdown)="wasOpen = open()" (click)="press()" (keydown.arrowdown)="$event.preventDefault(); show()">
      {{ text() }}<ng-icon [name]="text() ? 'lucideChevronDown' : 'lucideEllipsisVertical'" [size]="text() ? '15' : '18'" aria-hidden="true" />
    </button>
    <div #menu popover="auto" class="menu" role="menu" [attr.aria-label]="label()" (toggle)="toggled($event)" (keydown)="keys($event)"
      (transitionend)="drawn.set(open())">
      @if (drawn()) {
        @for (item of items(); track item.key) {
          <button type="button" role="menuitem" tabindex="-1" [class.danger]="item.danger" (click)="pick(item)">
            @if (item.icon) {<ng-icon [name]="item.icon" size="16" aria-hidden="true" />}{{ item.label }}
          </button>
        }
      }
    </div>
  `,
  styles: [MENU_MOTION, `
    :host { display: inline-flex; }
    .dots { border-color: transparent; background: transparent; box-shadow: none; }
    .dots[aria-expanded='true'] { background: var(--raise); color: var(--ink); }
    .menu {
      position: fixed; inset: auto; margin: 0; padding: 6px; min-width: 210px; max-width: calc(100vw - 16px); max-height: 60dvh; overflow-y: auto;
      border: 1px solid var(--line-strong); border-radius: var(--r2); background: var(--raise); color: var(--ink);
      box-shadow: 0 14px 36px -12px rgba(0, 0, 0, 0.55);
    }
    .menu button {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 38px; padding: 6px 10px; border: 0; border-radius: var(--r1);
      background: none; color: var(--ink); font: inherit; font-size: 14.5px; line-height: 1.3; text-align: left; cursor: pointer;
    }
    .menu ng-icon { flex: none; color: var(--ink-3); }
    .menu .danger, .menu .danger ng-icon { color: var(--danger); }
    .menu button:focus { outline: none; background: var(--line); }
    .menu button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    @media (hover: hover) { .menu button:hover { background: var(--line); } }
    @media (pointer: coarse) { .menu button { min-height: 46px; font-size: 16px; } }
  `],
})
export class RowMenuComponent implements OnDestroy {
  readonly label = input.required<string>();
  readonly items = input.required<readonly MenuItem[]>();
  readonly text = input('');
  readonly disabled = input(false);
  readonly picked = output<string>();

  protected readonly open = signal(false);
  /** The entries stay until the menu has faded out. */
  protected readonly drawn = signal(false);
  /** A press on the button of an open menu has already closed it when the click comes. */
  protected wasOpen = false;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');
  private readonly changes = inject(ChangeDetectorRef);
  private readonly onScroll = (event: Event): void => {
    if (event.target !== this.menu().nativeElement) this.hide();
  };

  ngOnDestroy(): void {
    document.removeEventListener('scroll', this.onScroll, true);
  }

  protected press(): void {
    if (this.wasOpen) this.hide();
    else this.show();
    this.wasOpen = false;
  }

  protected show(): void {
    if (this.open()) return;
    this.open.set(true);
    this.drawn.set(true);
    this.changes.detectChanges(); // the items have to be there to be measured
    const menu = this.menu().nativeElement;
    menu.showPopover();
    this.place(menu);
    this.buttons()[0]?.focus({ preventScroll: true });
    document.addEventListener('scroll', this.onScroll, true);
  }

  protected toggled(event: Event): void {
    // the event comes a moment later, when the menu may be open again
    if ((event as ToggleEvent).newState === 'closed' && !this.menu().nativeElement.matches(':popover-open')) this.closed();
  }

  protected pick(item: MenuItem): void {
    this.hide();
    // a panel that opens now gives the focus back to this button
    this.trigger().nativeElement.focus({ preventScroll: true });
    this.picked.emit(item.key);
  }

  protected keys(event: KeyboardEvent): void {
    const buttons = this.buttons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: (at + 1) % buttons.length, ArrowUp: (at - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
    if (event.key === 'Tab') this.hide();
    if (to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  }

  private hide(): void {
    if (!this.open()) return;
    this.closed();
    this.menu().nativeElement.hidePopover();
  }

  private closed(): void {
    this.open.set(false);
    document.removeEventListener('scroll', this.onScroll, true);
  }

  private buttons(): HTMLButtonElement[] {
    return Array.from(this.menu().nativeElement.querySelectorAll('button'));
  }

  /** Under the button and in line with its right edge; above it where there is no room. */
  private place(menu: HTMLElement): void {
    const at = this.trigger().nativeElement.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = menu;
    const left = Math.min(Math.max(EDGE, at.right - width), innerWidth - width - EDGE);
    const under = at.bottom + GAP;
    const fits = under + height + EDGE <= innerHeight;
    const top = fits ? under : Math.max(EDGE, at.top - GAP - height);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.transformOrigin = `${fits ? 'top' : 'bottom'} right`;
    menu.style.setProperty('--pop-dy', fits ? '-4px' : '4px');
  }
}
