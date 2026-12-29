import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Block, Inline, parseAnswer } from './answer-format';

/**
 * One chatbot answer, laid out from its plain text: paragraphs, headings, numbered steps and
 * bullets; citations as small numbered chips (their number is the source card's, the title in the
 * tooltip; a click asks the page to show that card); links open in a new tab. A caret blinks at the
 * end while the answer is still streaming.
 */
@Component({
  selector: 'app-answer',
  standalone: true,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #run let-tokens>
      @for (t of tokens; track $index) {
        @switch (t.kind) {
          @case ('text') {{{ t.text }}}
          @case ('strong') {<strong>{{ t.text }}</strong>}
          @case ('link') {<a [href]="t.href" target="_blank" rel="noopener noreferrer">{{ t.text }}</a>}
          @case ('cite') {
            @for (ref of t.refs; track ref) {
              <button type="button" class="cite" [attr.title]="titleOf(ref)" [attr.aria-label]="'Source ' + numberOf(ref) + ': ' + titleOf(ref)" (click)="cite.emit(ref)">{{ numberOf(ref) }}</button>
            }
          }
        }
      }
    </ng-template>

    @for (b of blocks(); track $index; let lastBlock = $last) {
      @switch (b.kind) {
        @case ('p') {<p><ng-container *ngTemplateOutlet="run; context: { $implicit: inlineOf(b) }" />@if (streaming() && lastBlock) {<span class="caret" aria-hidden="true"></span>}</p>}
        @case ('h') {<p class="h"><ng-container *ngTemplateOutlet="run; context: { $implicit: inlineOf(b) }" /></p>}
        @case ('ol') {
          <ol [attr.start]="startOf(b)" [style.counter-reset]="'step ' + (startOf(b) - 1)">
            @for (item of itemsOf(b); track $index; let lastItem = $last) {
              <li><ng-container *ngTemplateOutlet="run; context: { $implicit: item }" />@if (streaming() && lastBlock && lastItem) {<span class="caret" aria-hidden="true"></span>}</li>
            }
          </ol>
        }
        @case ('ul') {
          <ul>
            @for (item of itemsOf(b); track $index; let lastItem = $last) {
              <li><ng-container *ngTemplateOutlet="run; context: { $implicit: item }" />@if (streaming() && lastBlock && lastItem) {<span class="caret" aria-hidden="true"></span>}</li>
            }
          </ul>
        }
      }
    } @empty {
      @if (streaming()) {<p><span class="caret" aria-hidden="true"></span></p>}
    }
  `,
  styles: `
    :host { display: block; color: var(--ink); font-size: 15.5px; line-height: 1.65; overflow-wrap: anywhere; }
    p { margin: 0 0 var(--s3); white-space: pre-line; }
    p:last-child, ol:last-child, ul:last-child { margin-bottom: 0; }
    .h { margin: var(--s4) 0 var(--s2); font-weight: 600; }
    ol, ul { margin: 0 0 var(--s3); padding: 0; list-style: none; }
    ol > li { position: relative; padding-left: 36px; margin-bottom: var(--s2); counter-increment: step; }
    ol > li::before {
      content: counter(step); position: absolute; left: 0; top: 2px; display: grid; place-items: center;
      width: 24px; height: 24px; border-radius: 50%; background: var(--raise); border: 1px solid var(--line);
      color: var(--ink-2); font-family: var(--font-mono); font-size: 12px; font-weight: 600; line-height: 1;
    }
    ul > li { position: relative; padding-left: 20px; margin-bottom: var(--s1); }
    ul > li::before { content: ''; position: absolute; left: 6px; top: 0.72em; width: 5px; height: 5px; border-radius: 50%; background: var(--ink-3); }
    a { color: var(--duty-hover); text-decoration: underline; text-underline-offset: 2px; text-decoration-thickness: 1px; }
    strong { font-weight: 600; }
    .cite {
      display: inline-grid; place-items: center; min-width: 18px; height: 18px; margin: 0 1px 0 3px; padding: 0 5px;
      vertical-align: 2px; border: 1px solid var(--line); border-radius: 999px; background: var(--raise);
      color: var(--ink-2); font: 600 11px/1 var(--font-mono); cursor: pointer; box-shadow: var(--neu-key);
      transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .cite:active { box-shadow: var(--neu-pressed); transform: scale(0.97); }
    .cite:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    @media (hover: hover) {
      .cite:hover { background: var(--duty-tint); border-color: transparent; color: var(--duty-hover); transform: translateY(-1px); }
      .cite:active { transform: scale(0.97); }
    }
    .caret {
      display: inline-block; width: 8px; height: 1.05em; margin-left: 2px; vertical-align: -0.15em; border-radius: 2px;
      background: var(--duty); animation: blink 1s steps(2, start) infinite;
    }
    @keyframes blink { to { visibility: hidden; } }
    @media (prefers-reduced-motion: reduce) { .caret { animation: none; } }
  `,
})
export class AnswerComponent {
  readonly text = input.required<string>();
  readonly streaming = input(false);
  /** Each cited reference's number (its source card's) and title. */
  readonly sources = input<{ ref: string; title: string }[]>([]);
  readonly cite = output<string>();

  protected readonly blocks = computed(() => parseAnswer(this.text(), this.sources().map((s) => s.ref)));
  private readonly index = computed(() => new Map(this.sources().map((s, i) => [s.ref, { n: i + 1, title: s.title }])));

  protected numberOf(ref: string): string {
    return String(this.index().get(ref)?.n ?? ref);
  }

  protected titleOf(ref: string): string {
    const s = this.index().get(ref);
    return s ? `${ref}: ${s.title}` : ref;
  }

  protected inlineOf(b: Block): Inline[] {
    return b.kind === 'p' || b.kind === 'h' ? b.inline : [];
  }

  protected itemsOf(b: Block): Inline[][] {
    return b.kind === 'ol' || b.kind === 'ul' ? b.items : [];
  }

  protected startOf(b: Block): number {
    return b.kind === 'ol' ? b.start : 1;
  }
}
