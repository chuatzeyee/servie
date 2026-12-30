import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFlaskConical, lucideLock, lucidePencil, lucideTrash2 } from '@ng-icons/lucide';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { Rule, RuleIn } from '../models';
import { fmtInt } from '../ui/chart-math';
import { KIND_LABEL, patternError } from './rules-model';

interface Draft {
  label: string;
  priority: number;
  pattern: string;
}

const SHIPPED_NOTE = "This rule came with the app. You can turn it off or change its label, but you can't change its pattern or delete it.";

/** One rule: enabled switch, label and pattern, priority, hits; managers edit label/priority (and a custom rule's pattern) in place. */
@Component({
  selector: 'app-rule-row',
  standalone: true,
  imports: [FormsModule, NgIcon],
  providers: [provideIcons({ lucideFlaskConical, lucideLock, lucidePencil, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (draft(); as d) {
      <form class="edit enter" (ngSubmit)="save(d)" [attr.aria-label]="'Edit rule ' + rule().pattern">
        <label class="f grow">Label
          <input class="input" name="label" required maxlength="160" [ngModel]="d.label" (ngModelChange)="edit('label', $event)" />
        </label>
        <label class="f prio">Priority
          <input class="input mono" type="number" name="priority" min="0" max="10000" [ngModel]="d.priority"
            (ngModelChange)="edit('priority', +$event)" />
        </label>
        @if (rule().shipped) {
          <p class="f wide lock"><ng-icon name="lucideLock" size="13" aria-hidden="true" /><span>{{ shippedNote }}</span></p>
        } @else {
          <label class="f wide">Pattern
            <input class="input mono" name="pattern" required spellcheck="false" [ngModel]="d.pattern" (ngModelChange)="edit('pattern', $event)" />
          </label>
        }
        <div class="f wide buttons">
          <button type="submit" class="btn btn-sm btn-primary" [disabled]="busy() || !!problem(d)">{{ busy() ? 'Saving...' : 'Save' }}</button>
          <button type="button" class="btn btn-sm btn-ghost" [disabled]="busy()" (click)="stopEdit()">Cancel</button>
          <button type="button" class="link" (click)="openEditor.emit(rule())">Open in the editor to preview</button>
          @if (problem(d) || error()) {<span class="err" role="alert">{{ problem(d) || error() }}</span>}
        </div>
      </form>
    } @else {
      <div class="row" [class.off]="!rule().enabled" [class.busy]="busy()">
        <span class="on">
          @if (isManager()) {
            <button type="button" role="switch" class="switch" [attr.aria-checked]="rule().enabled" [disabled]="busy()"
              [attr.aria-label]="'Rule ' + (showLabel() ? rule().label + ', ' : '') + rule().pattern + ' enabled'" (click)="toggle()"><span></span></button>
          } @else {
            <span class="state">{{ rule().enabled ? 'On' : 'Off' }}</span>
          }
        </span>
        <span class="rule">
          @if (showLabel()) {<span class="label">{{ rule().label }} <span class="kind">{{ kindLabel[rule().kind] }}</span></span>}
          <code class="pattern" [title]="rule().pattern">@for (p of parts(); track $index) {<span>{{ p }}</span><wbr />}</code>
        </span>
        <span class="facts">
          <span class="num pri"><span class="cap">Priority </span>{{ rule().priority }}</span>
          <span class="num hits">
            @if (hits() === null) {<span class="skeleton hit-sk" aria-hidden="true"></span>}
            @else {<span class="n enter-fade">{{ fmt(hits()!) }}</span><span class="cap"> hits</span>}
          </span>
          @if (rule().shipped) {
            <span class="src" [title]="shippedNote"><ng-icon name="lucideLock" size="13" aria-hidden="true" />Shipped</span>
          } @else {
            <span class="src custom" title="Added by your team">Custom</span>
          }
        </span>
        @if (isManager()) {
          <span class="acts">
            <button type="button" class="icon m-edit" title="Edit rule" [attr.aria-label]="'Edit rule ' + rule().pattern" (click)="openEditor.emit(rule())">
              <ng-icon name="lucidePencil" size="16" /></button>
            <button type="button" class="icon d-only" title="Edit label and priority" [attr.aria-label]="'Edit rule ' + rule().pattern" (click)="startEdit()">
              <ng-icon name="lucidePencil" size="15" /></button>
            <button type="button" class="icon d-only" title="Open in the editor to test and preview" [attr.aria-label]="'Test and preview rule ' + rule().pattern"
              (click)="openEditor.emit(rule())"><ng-icon name="lucideFlaskConical" size="15" /></button>
            @if (!rule().shipped) {
              <button type="button" class="icon del" title="Delete rule" [attr.aria-label]="'Delete rule ' + rule().pattern" (click)="remove.emit(rule())">
                <ng-icon name="lucideTrash2" size="15" /></button>
            }
          </span>
        }
      </div>
      @if (error()) {<p class="err row-err" role="alert">{{ error() }}</p>}
    }
  `,
  styles: `
    :host { display: block; }
    .row {
      display: grid; grid-template-columns: var(--rule-cols); align-items: center; gap: var(--s1) var(--rule-gap, 12px);
      min-height: 48px; padding: 6px var(--s2); border-radius: var(--r1); font-size: var(--t-small);
      transition: background-color var(--dur-1) var(--ease-out), opacity var(--dur-2);
    }
    .row.busy { opacity: 0.6; }
    .rule { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .label { color: var(--ink); font-size: 14px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
    .kind { color: var(--ink-3); font-size: 12px; font-weight: 400; }
    .pattern {
      color: var(--ink-2); font-family: var(--font-mono); font-size: 12.5px; line-height: 1.45; overflow-wrap: break-word;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; max-height: 2.9em;
      transition: max-height var(--dur-2) var(--ease-out);
    }
    .label + .pattern { color: var(--ink-3); }
    @media (hover: hover) {
      .row:hover { background: var(--raise); }
      .row:hover .pattern { -webkit-line-clamp: 12; max-height: 17.4em; transition-delay: 120ms; }
    }
    .row:focus-within .pattern { -webkit-line-clamp: 12; max-height: 17.4em; }
    .off .pattern, .off .label { color: var(--ink-3); text-decoration: line-through; text-decoration-color: var(--ink-4); }
    .num { text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; color: var(--ink-2); white-space: nowrap; }
    .cap, .icon.m-edit { display: none; }
    .facts { display: contents; }
    .hits { color: var(--ink); font-weight: 600; }
    .off .hits { color: var(--ink-3); }
    .hit-sk { display: inline-block; width: 36px; height: 10px; vertical-align: middle; }
    .src { display: inline-flex; align-items: center; gap: 4px; justify-self: start; color: var(--ink-3); font-size: 12px; white-space: nowrap; }
    .src.custom { padding: 1px 8px; border-radius: 999px; background: var(--duty-tint); color: var(--duty-hover); font-weight: 600; }
    .state { color: var(--ink-3); font-size: 12px; }
    .switch {
      position: relative; display: block; width: 34px; height: 20px; padding: 0; border: 1px solid var(--line-strong); border-radius: 999px;
      background: var(--inset); box-shadow: var(--neu-inset); cursor: pointer;
      transition: background-color var(--dur-2) var(--ease-out), border-color var(--dur-2) var(--ease-out);
    }
    .switch::after { content: ''; position: absolute; inset: -12px -6px; }
    .switch span {
      position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 999px; background: var(--ink-3);
      box-shadow: var(--neu-key);
      transition: transform var(--dur-2) var(--ease-key), width var(--dur-1) var(--ease-key), background-color var(--dur-2) var(--ease-out);
    }
    .switch[aria-checked='true'] { background: color-mix(in srgb, var(--ok) 30%, var(--inset)); border-color: color-mix(in srgb, var(--ok) 60%, transparent); }
    .switch[aria-checked='true'] span { transform: translateX(14px); background: var(--ok); }
    .switch:active:not(:disabled) span { width: 17px; }
    .switch[aria-checked='true']:active:not(:disabled) span { transform: translateX(11px); }
    @media (hover: hover) { .switch:hover:not(:disabled) { border-color: var(--ink-3); } }
    .switch:focus-visible, .icon:focus-visible, .link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .acts { display: flex; justify-content: flex-end; gap: 2px; }
    .icon {
      display: inline-grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 999px;
      background: transparent; color: var(--ink-3); cursor: pointer;
      transition: color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .icon ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      .icon:hover { color: var(--ink); background: var(--panel); box-shadow: var(--neu-key); transform: translateY(-1px); }
      .icon:hover ng-icon { transform: scale(1.1); }
      .icon.del:hover { color: var(--danger); background: var(--danger-tint); }
    }
    .icon:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .edit {
      display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s2) var(--s3); margin: 4px 0; padding: var(--s3);
      border: 1px solid var(--ring); border-radius: var(--r2); background: var(--raise);
    }
    .f { display: flex; flex-direction: column; gap: 4px; color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; }
    .grow { flex: 1 1 240px; }
    .prio { flex: 0 0 110px; }
    .wide { flex: 1 1 100%; }
    .f .input {
      height: var(--ta-ctl-h); padding: 0 12px; border-radius: var(--ta-ctl-r); font-size: var(--t-small);
      text-transform: none; letter-spacing: 0; font-weight: 400;
    }
    .mono { font-family: var(--font-mono); }
    .lock { flex-direction: row; flex-wrap: nowrap; align-items: flex-start; gap: 6px; margin: 0; text-transform: none; letter-spacing: 0; font-weight: 400; font-size: var(--t-small); line-height: 1.45; }
    .lock ng-icon { flex: none; margin-top: 2px; }
    .buttons { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--s2); text-transform: none; letter-spacing: 0; }
    .link { min-height: 32px; border: 0; background: none; color: var(--duty-hover); font-size: var(--t-small); font-weight: 600; cursor: pointer; }
    @media (hover: hover) { .link:hover { text-decoration: underline; } }
    .err { color: var(--danger); font-size: var(--t-small); font-weight: 500; }
    .row-err { margin: 0 0 var(--s1) 60px; }
    @media (pointer: coarse) { .icon { width: 44px; height: 44px; } .link { min-height: 44px; } }
    /* narrow cards: two lines per rule, the switch beside the text, the facts and actions under it */
    @container rules (max-width: 640px) {
      .row { grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: 'rule acts on' 'facts facts facts'; gap: 4px var(--s1); padding: var(--s2) 0; }
      .on { grid-area: on; padding-left: var(--s1); }
      .rule { grid-area: rule; align-self: start; }
      .facts { grid-area: facts; display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--s3); min-width: 0; }
      .num { font-family: var(--font-ui); font-weight: 400; color: var(--ink-3); }
      .pri { color: var(--ink-2); font-family: var(--font-mono); }
      .n { font-family: var(--font-mono); font-weight: 600; color: var(--ink); }
      .cap { display: inline; color: var(--ink-3); font-family: var(--font-ui); }
      .acts { grid-area: acts; align-self: start; margin-top: -10px; }
      .icon.d-only { display: none; }
      .icon.m-edit { display: inline-grid; }
      .row-err { margin-left: 0; }
    }
  `,
})
export class RuleRowComponent {
  readonly rule = input.required<Rule>();
  readonly hits = input<number | null>(null);
  readonly isManager = input(false);
  /** Show the rule's label above its pattern (a group of one rule has no heading of its own). */
  readonly showLabel = input(false);
  /** Emits the saved rule after an inline edit or an enable/disable. */
  readonly updated = output<Rule>();
  readonly openEditor = output<Rule>();
  readonly remove = output<Rule>();

  private readonly api = inject(TicketsApi);
  protected readonly draft = signal<Draft | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly shippedNote = SHIPPED_NOTE;
  protected readonly fmt = fmtInt;
  protected readonly kindLabel = KIND_LABEL;
  /** Pattern split after each '|', so long alternations wrap between alternatives rather than inside them. */
  protected readonly parts = computed(() => {
    const parts = this.rule().pattern.split('|');
    return parts.map((p, i) => (i < parts.length - 1 ? `${p}|` : p));
  });

  protected startEdit(): void {
    const r = this.rule();
    this.error.set('');
    this.draft.set({ label: r.label, priority: r.priority, pattern: r.pattern });
  }

  protected edit<K extends keyof Draft>(key: K, value: Draft[K]): void {
    this.draft.update((d) => (d ? { ...d, [key]: value } : d));
  }

  protected stopEdit(): void {
    this.draft.set(null);
    this.error.set('');
  }

  protected problem(d: Draft): string {
    if (!d.label.trim()) return 'Enter a label.';
    if (!Number.isInteger(d.priority) || d.priority < 0 || d.priority > 10000) return 'Priority is a whole number from 0 to 10,000.';
    return this.rule().shipped ? '' : patternError(d.pattern);
  }

  protected save(d: Draft): void {
    if (this.problem(d)) return;
    const r = this.rule();
    const pattern = r.shipped ? r.pattern : d.pattern.trim();
    this.send({ kind: r.kind, pattern, label: d.label.trim(), priority: d.priority, enabled: r.enabled }, () => this.draft.set(null));
  }

  protected toggle(): void {
    const { kind, pattern, label, priority, enabled } = this.rule();
    this.send({ kind, pattern, label, priority, enabled: !enabled });
  }

  private send(body: RuleIn, done: () => void = () => undefined): void {
    this.busy.set(true);
    this.error.set('');
    this.api.updateRule(this.rule().id, body).subscribe({
      next: (saved) => {
        this.busy.set(false);
        done();
        this.updated.emit(saved);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(e, 'Could not save the rule.'));
      },
    });
  }
}
