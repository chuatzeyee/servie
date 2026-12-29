import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideX } from '@ng-icons/lucide';
import { FacetRow } from '../models';
import { fmtInt } from '../ui/chart-math';

let nextId = 0;
const POP_WIDTH = 340;
const EDGE = 16;

/**
 * One filter chip: a trigger that opens a type-ahead combobox over facet values (with counts),
 * plus a remove button while a value is set. Emits `pick` / `cleared`; holds no view state of its own.
 */
@Component({
  selector: 'app-facet-combobox',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onOutside($event)' },
  template: `
    <div class="fchip" [class.on]="!!value()">
      <button #trigger type="button" class="trigger" aria-haspopup="listbox" [attr.aria-expanded]="open()"
        [disabled]="disabled()" (click)="toggle()">
        <span class="name">{{ label() }}</span>
        @if (value()) {<span class="val" [title]="value()">{{ value() }}</span>}
        <ng-icon name="lucideChevronDown" size="14" class="chev" />
      </button>
      @if (value()) {
        <button type="button" class="clear" [attr.aria-label]="'Remove ' + label() + ' filter: ' + value()"
          (click)="clear()"><ng-icon name="lucideX" size="14" /></button>
      }
    </div>
    @if (open()) {
      <div class="scrim" [class.closing]="closing()" (click)="close(false)"></div>
      <div class="pop" [class.end]="alignEnd()" [class.closing]="closing()" (keydown)="onKey($event)">
        <div class="sheet-head" aria-hidden="true"><span class="grab"></span><span class="sheet-title">{{ label() }}</span></div>
        <input #search type="text" role="combobox" aria-autocomplete="list" aria-expanded="true"
          [attr.aria-controls]="listId" [attr.aria-activedescendant]="activeId()"
          [attr.aria-label]="'Filter by ' + label()" [placeholder]="'Find ' + label().toLowerCase()"
          autocomplete="off" spellcheck="false" [value]="text()" (input)="onInput($event)" />
        <ul #list role="listbox" [id]="listId" [attr.aria-label]="label()">
          @for (o of matches(); track o.label; let i = $index) {
            <li role="option" [id]="optionId(i)" [attr.aria-selected]="o.label === value()" [class.active]="i === active()"
              (pointerdown)="$event.preventDefault()" (pointermove)="active.set(i)" (click)="choose(o.label)">
              <span class="opt">{{ o.label }}</span><span class="n">{{ fmt(o.count) }}</span>
            </li>
          } @empty {
            <li class="none" role="presentation">{{ options().length ? 'No matches' : 'No values in this period' }}</li>
          }
        </ul>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .fchip {
      display: inline-flex; align-items: stretch; height: var(--ta-ctl-h); max-width: 320px;
      border: 1px solid var(--line); border-radius: 999px; background: transparent; box-shadow: var(--neu-key);
      transition: border-color var(--dur-1, 140ms) var(--ease-out), background var(--dur-1, 140ms) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1, 140ms) var(--ease-out);
    }
    /* a filter that is set, or a chip whose list is open, is a key latched down */
    .fchip.on, .fchip:has(.trigger[aria-expanded='true']) { background: var(--duty-tint); box-shadow: var(--neu-latched); }
    .fchip.on { border-color: color-mix(in srgb, var(--duty) 55%, transparent); }
    .fchip:active { transform: scale(0.97); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    button { font: inherit; color: inherit; background: transparent; border: 0; cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .trigger {
      display: inline-flex; align-items: center; gap: 4px; min-width: 0; padding: 0 10px 0 12px;
      border-radius: 999px; color: var(--ink-2); font-size: var(--t-small); white-space: nowrap;
    }
    .trigger:disabled { cursor: progress; opacity: 0.6; }
    .on .trigger { padding-right: 4px; color: var(--ink); }
    .on .name { color: var(--ink-3); }
    .on .name::after { content: ':'; }
    .val { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
    .chev { flex: none; color: var(--ink-3); transition: transform var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .clear ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    [aria-expanded='true'] .chev { transform: rotate(180deg); }
    .clear {
      display: inline-flex; align-items: center; justify-content: center; width: 30px; margin: 2px 2px 2px 0;
      border-radius: 999px; color: var(--ink-2);
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
    }
    .scrim, .sheet-head { display: none; }
    .pop {
      position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; width: 340px; max-width: calc(100vw - 32px);
      padding: 6px; border: 1px solid var(--line-strong); border-radius: var(--r2);
      background: var(--popover); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45); transform-origin: top left;
    }
    .pop.end { left: auto; right: 0; transform-origin: top right; }
    input {
      width: 100%; height: var(--ta-ctl-h); padding: 0 12px; border: 1px solid var(--line); border-radius: var(--ta-ctl-r);
      background: var(--well); color: var(--ink); font: inherit; font-size: var(--t-small);
      box-shadow: var(--neu-inset); transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    input:focus { outline: none; border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    input::placeholder { color: var(--ink-3); }
    ul { max-height: 320px; margin: 6px 0 0; padding: 0; overflow-y: auto; overscroll-behavior: contain; list-style: none; scrollbar-width: thin; }
    li[role='option'] {
      display: flex; align-items: baseline; gap: var(--s2); padding: 8px 10px; border-radius: 6px;
      color: var(--ink-2); font-size: var(--t-small); cursor: pointer;
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
    }
    li.active { background: var(--raise); color: var(--ink); }
    li[aria-selected='true'] { color: var(--duty-hover); font-weight: 600; }
    .opt { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .n { flex: none; font-family: var(--font-mono); font-variant-numeric: tabular-nums; color: var(--ink-3); }
    .none { padding: 10px; color: var(--ink-3); font-size: var(--t-small); }
    @media (hover: hover) {
      .fchip:hover { border-color: var(--line-strong); }
      .fchip:hover:not(.on):not(:has(.trigger[aria-expanded='true'])) { transform: translateY(-1px); }
      .fchip:active:hover { transform: scale(0.97); }
      .clear:hover { background: var(--raise); color: var(--ink); }
      .clear:hover ng-icon { transform: scale(1.1); }
    }
    @media (pointer: coarse) {
      .fchip { height: 44px; }
      .clear { width: 40px; }
      li[role='option'] { align-items: center; min-height: 44px; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .pop { animation: pop-in 160ms cubic-bezier(0.2, 0.7, 0.3, 1) both; }
      .pop.closing { animation: pop-out 110ms cubic-bezier(0.4, 0, 1, 1) both; }
      .scrim { animation: fade 200ms ease-out both; }
      .scrim.closing { animation: fade 160ms ease-in reverse both; }
    }
    @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    @keyframes pop-out { to { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    @keyframes fade { from { opacity: 0; } }
    @keyframes sheet-in { from { opacity: 0; transform: translateY(24px) scale(0.98); } }
    @keyframes sheet-out { to { opacity: 0; transform: translateY(24px) scale(0.98); } }
    /* phones: a bottom sheet over a scrim, clear of the chip row and the keyboard */
    @media (max-width: 600px) {
      .scrim { display: block; position: fixed; inset: 0; z-index: 94; background: rgba(0, 0, 0, 0.5); }
      /* docked just above the bottom tab bar, which stays on top of page content */
      .pop, .pop.end {
        position: fixed; inset: auto 8px calc(var(--above-nav, 0px) + 8px) 8px; z-index: 95; width: auto; max-width: none;
        max-height: calc(100dvh - var(--above-nav, 0px) - 96px); display: flex; flex-direction: column;
        padding: 0 var(--s3) var(--s3); border-radius: var(--r3); box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.5);
        transform-origin: bottom center;
      }
      .sheet-head { display: grid; justify-items: center; gap: 10px; padding: 8px 0 12px; }
      .grab { width: 44px; height: 4px; border-radius: 999px; background: var(--line-strong); }
      .sheet-title { justify-self: start; color: var(--ink); font-size: var(--t-h2); font-weight: 600; }
      input { flex: none; height: 44px; font-size: 16px; }
      ul { flex: 1; max-height: none; min-height: 0; }
      li[role='option'] { font-size: 15px; }
    }
    @media (max-width: 600px) and (prefers-reduced-motion: no-preference) {
      .pop { animation: sheet-in 280ms var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) both; }
      .pop.closing { animation: sheet-out 200ms cubic-bezier(0.4, 0, 1, 1) both; }
    }
  `,
})
export class FacetComboboxComponent {
  readonly label = input.required<string>();
  readonly options = input.required<FacetRow[]>();
  readonly value = input('');
  readonly disabled = input(false);
  readonly pick = output<string>();
  readonly cleared = output<void>();

  protected readonly fmt = fmtInt;
  protected readonly listId = `facet-list-${nextId++}`;
  protected readonly open = signal(false);
  protected readonly text = signal('');
  protected readonly active = signal(0);
  /** Open towards the left when the popover would run off the right edge of the window. */
  protected readonly alignEnd = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly search = viewChild<ElementRef<HTMLInputElement>>('search');
  private readonly list = viewChild<ElementRef<HTMLUListElement>>('list');

  /** Type-ahead: case-insensitive substring match, keeping the facet's count order. */
  protected readonly matches = computed<FacetRow[]>(() => {
    const needle = this.text().trim().toLowerCase();
    const rows = this.options();
    return needle ? rows.filter((r) => r.label.toLowerCase().includes(needle)) : rows;
  });
  protected readonly activeId = computed(() => (this.matches().length ? this.optionId(this.active()) : null));

  /** Playing the exit animation; the popover stays mounted until it ends. */
  protected readonly closing = signal(false);
  private closeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // focus the type-ahead box as soon as the popover renders; on touch screens the keyboard would hide the list
    effect(() => {
      const el = this.search()?.nativeElement;
      if (el && !matchMedia('(pointer: coarse)').matches) el.focus();
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.closeTimer));
  }

  protected optionId(i: number): string {
    return `${this.listId}-${i}`;
  }

  protected toggle(): void {
    if (this.open() && !this.closing()) {
      this.close(true);
      return;
    }
    this.text.set('');
    const selected = this.options().findIndex((o) => o.label === this.value());
    this.active.set(Math.max(0, selected));
    const left = this.host.nativeElement.getBoundingClientRect().left;
    this.alignEnd.set(left + POP_WIDTH > window.innerWidth - EDGE);
    clearTimeout(this.closeTimer);
    this.closing.set(false);
    this.open.set(true);
    this.scrollActiveIntoView();
  }

  protected onInput(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.matches().length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!count) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.active.update((i) => (i + step + count) % count);
        this.scrollActiveIntoView();
        return;
      }
      case 'Enter': {
        event.preventDefault();
        const row = this.matches()[this.active()];
        if (row) this.choose(row.label);
        return;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.close(true);
        return;
      case 'Tab':
        this.close(false);
        return;
    }
  }

  protected choose(label: string): void {
    this.close(true);
    if (label !== this.value()) this.pick.emit(label);
  }

  protected clear(): void {
    this.cleared.emit();
    this.trigger().nativeElement.focus();
  }

  protected onOutside(event: PointerEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close(false);
  }

  protected close(refocus: boolean): void {
    if (!this.open() || this.closing()) return;
    if (refocus) this.trigger().nativeElement.focus();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.open.set(false);
      return;
    }
    this.closing.set(true);
    const sheet = matchMedia('(max-width: 600px)').matches;
    this.closeTimer = setTimeout(() => {
      this.open.set(false);
      this.closing.set(false);
    }, sheet ? 200 : 110);
  }

  private scrollActiveIntoView(): void {
    afterNextRender(
      () => this.list()?.nativeElement.querySelector('li.active')?.scrollIntoView({ block: 'nearest' }),
      { injector: this.injector },
    );
  }
}
