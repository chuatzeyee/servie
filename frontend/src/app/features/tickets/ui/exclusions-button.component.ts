import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEyeOff } from '@ng-icons/lucide';
import { ExclusionsStore } from '../state/exclusions-store';
import { TicketsStore } from '../state/tickets-store';
import { mediaSignal } from './motion';
import { TopicPickerComponent } from './topic-picker.component';

const POP_WIDTH = 420;

/**
 * The filter bar's 'Excluded' control, beside 'Hide alerts': how many topics are excluded, and a
 * popover to tick topics in or out (the same list as Settings, saved at once).
 */
@Component({
  selector: 'tk-exclusions-button',
  standalone: true,
  imports: [NgIcon, RouterLink, TopicPickerComponent],
  providers: [provideIcons({ lucideEyeOff })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:click)': 'onDocumentClick($event)',
    '(keydown.escape)': 'close(true)',
  },
  template: `
    <button type="button" class="open" (click)="toggle()" aria-haspopup="dialog" [attr.aria-expanded]="open()"
      title="Excluded topics: left out while Hide alerts is on">
      <ng-icon name="lucideEyeOff" size="15" aria-hidden="true" />
      <span [class.visually-hidden]="narrow()">Excluded</span>
      @if (count()) {<span class="badge mono">{{ count() }}</span>}
    </button>
    @if (open()) {
      <div class="pop" [class.right]="alignRight()" role="dialog" aria-label="Excluded topics">
        <div class="head">
          <h3>Excluded topics</h3>
          <p class="note">
            @if (hiding()) {Left out of every figure while <b>Hide alerts</b> is on.} @else {<b>Hide alerts</b> is off, so these are counted now.}
            Tick topics that are not incidents or problems.
          </p>
        </div>
        <tk-topic-picker [height]="300" />
        <a class="manage" routerLink="/tickets/settings" [queryParams]="{ section: 'rules' }" (click)="open.set(false)">Also in Settings, Classification rules</a>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: inline-block; }
    .open {
      display: inline-flex; align-items: center; gap: 6px; height: var(--ta-ctl-h); padding: 0 9px 0 10px; border: 1px solid var(--line);
      border-radius: var(--ta-ctl-r); background: var(--raise); color: var(--ink-2); font: inherit; font-size: var(--t-small); font-weight: 500; cursor: pointer;
      box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .open ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .open:active { transform: scale(0.97); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    @media (hover: hover) {
      .open:hover { border-color: var(--line-strong); }
      .open:hover:not([aria-expanded='true']) { transform: translateY(-1px); }
      .open:active:hover { transform: scale(0.97); }
      .open:hover ng-icon { transform: scale(1.1); }
    }
    /* open: the key stays latched down while its popover is up */
    .open[aria-expanded='true'] { background: var(--duty-tint); box-shadow: var(--neu-latched), inset 0 0 0 1px var(--ring); }
    .open:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .badge {
      min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--duty-tint); color: var(--duty-hover);
      font-size: 12px; font-weight: 600; line-height: 20px; text-align: center;
    }
    .pop {
      position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; display: flex; flex-direction: column; gap: var(--s3);
      width: 420px; max-width: calc(100vw - 28px); padding: var(--s4); border: 1px solid var(--line-strong); border-radius: var(--r2);
      background: var(--raise); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45); animation: pop-in var(--dur-1) var(--ease-out) backwards;
    }
    .pop.right { left: auto; right: 0; }
    @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    h3 { margin: 0; color: var(--ink); font-size: var(--t-body); font-weight: 600; }
    .note { margin: 4px 0 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .note b { color: var(--ink-2); font-weight: 600; }
    .manage { align-self: flex-start; color: var(--duty-hover); font-size: 12.5px; font-weight: 500; }
  `,
})
export class ExclusionsButtonComponent {
  private readonly ex = inject(ExclusionsStore);
  private readonly tickets = inject(TicketsStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly open = signal(false);
  /** Opens to the left when there is no room for it on the right. */
  protected readonly alignRight = signal(false);
  /** Laptop widths keep the filter bar on one line: the icon and count, the words in the tooltip. */
  protected readonly narrow = mediaSignal('(max-width: 1600px)');
  protected readonly count = computed(() => this.ex.topics().length);
  protected readonly hiding = computed(() => this.tickets.view().noise === 'hide');

  constructor() {
    this.ex.loadList(); // the count on the button; the topics load only when the picker opens
  }

  protected toggle(): void {
    if (!this.open()) {
      const box = this.host.nativeElement.getBoundingClientRect();
      this.alignRight.set(box.left + POP_WIDTH > window.innerWidth - 14);
    }
    this.open.set(!this.open());
  }

  protected close(refocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    if (refocus) this.host.nativeElement.querySelector<HTMLButtonElement>('.open')?.focus({ preventScroll: true });
  }

  protected onDocumentClick(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close(false);
  }
}
