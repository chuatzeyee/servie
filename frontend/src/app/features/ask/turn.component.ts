import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCheck, lucideCircleAlert, lucideCopy, lucideExternalLink, lucideImage, lucideLifeBuoy, lucideRotateCcw, lucideThumbsDown,
  lucideThumbsUp, lucideTicket,
} from '@ng-icons/lucide';
import { TicketSystemService } from '../../core/ticket-system.service';
import { citedRefs } from './answer-format';
import { AnswerComponent } from './answer.component';
import { StreamSource } from './chat-stream';

export type Phase = 'searching' | 'writing' | 'done' | 'stopped' | 'error';

export interface Turn {
  key: string; // local id
  role: 'user' | 'assistant';
  content: string;
  qid?: number; // the server's question id, for feedback
  phase?: Phase;
  sources?: StreamSource[];
  matched?: boolean;
  rating?: -1 | 0 | 1;
  error?: string;
}

/**
 * One answer from the IT help chatbot: what it is doing (searching, then writing with how many
 * sources), the answer as it streams, the sources it cites as numbered cards (the numbers its
 * citation chips use) and the related ones it did not, and actions: copy, helpful or not, retry
 * (latest answer) and raise a ticket when it could not help.
 */
@Component({
  selector: 'app-turn',
  standalone: true,
  imports: [NgIcon, AnswerComponent],
  providers: [provideIcons({ lucideCheck, lucideCircleAlert, lucideCopy, lucideExternalLink, lucideImage, lucideLifeBuoy, lucideRotateCcw, lucideThumbsDown, lucideThumbsUp, lucideTicket })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="avatar" aria-hidden="true"><ng-icon name="lucideLifeBuoy" size="16" /></div>
    <div class="body">
      @if (turn().phase === 'searching' || (turn().phase === 'writing' && !turn().content)) {
        <p class="status" role="status">
          <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
          @if (turn().phase === 'searching') {Searching the knowledge base} @else {Found {{ count() }}, writing the answer}
        </p>
      }
      @if (turn().content) {
        <app-answer [text]="turn().content" [streaming]="turn().phase === 'writing'" [sources]="numbered()" (cite)="show($event)" />
      }
      @if (turn().phase === 'stopped') {<p class="note">Stopped.</p>}
      @if (turn().phase === 'error') {
        <div class="err" role="alert">
          <ng-icon name="lucideCircleAlert" size="16" aria-hidden="true" />
          <span>{{ turn().error }}</span>
          <button type="button" class="btn btn-sm" (click)="retry.emit()">Try again</button>
        </div>
      }

      @if (settled() && numbered().length) {
        <section class="sources" aria-label="Sources">
          <h3>Sources</h3>
          <ol>
            @for (s of numbered(); track s.ref; let i = $index) {
              <li [attr.data-ref]="s.ref" [class.flash]="flash() === s.ref">
                <span class="n">{{ i + 1 }}</span>
                @if (s.url) {
                  <a class="card" [href]="s.url" target="_blank" rel="noopener noreferrer">
                    <span class="title">{{ s.title }}</span>
                    <span class="meta"><span class="ref">{{ s.ref }}</span>@if (s.has_images) {<span class="pill"><ng-icon name="lucideImage" size="12" aria-hidden="true" />Screenshots in the article</span>}<span class="open">Open in {{ ticketSystem.name() }}<ng-icon name="lucideExternalLink" size="12" aria-hidden="true" /></span></span>
                  </a>
                } @else if (s.kind === 'case') {
                  <span class="card">
                    <span class="title">{{ s.title }}</span>
                    <span class="meta"><span class="pill">Past case</span></span>
                  </span>
                } @else {
                  <span class="card">
                    <span class="title">{{ s.title }}</span>
                    <span class="meta"><span class="ref">{{ s.ref }}</span><span class="pill">Past ticket</span></span>
                  </span>
                }
              </li>
            }
          </ol>
          @if (related().length) {
            <p class="related">Also related:
              @for (s of related(); track s.ref; let last = $last) {
                @if (s.url) {<a [href]="s.url" target="_blank" rel="noopener noreferrer">{{ s.title }}</a>} @else {<span>{{ s.title }}</span>}@if (!last) {<span>, </span>}
              }
            </p>
          }
        </section>
      }

      @if (settled() && turn().phase !== 'error') {
        @if (!turn().matched || turn().rating === -1) {
          <div class="ticket">
            <span>{{ turn().matched ? "That answer didn't help." : 'The knowledge base has nothing on this yet.' }} IT can take it from here.</span>
            @if (canRaise()) {<button type="button" class="btn btn-sm" (click)="ticket.emit()"><ng-icon name="lucideTicket" size="15" aria-hidden="true" />Raise a ticket</button>}
          </div>
        }
        <div class="actions">
          <button type="button" class="act" (click)="copy.emit()" [attr.aria-label]="copied() ? 'Copied' : 'Copy answer'" [title]="copied() ? 'Copied' : 'Copy answer'">
            <ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" size="15" aria-hidden="true" />
          </button>
          @if (turn().qid && turn().matched) {
            <button type="button" class="act" [class.on]="turn().rating === 1" [attr.aria-pressed]="turn().rating === 1" (click)="rate.emit(turn().rating === 1 ? 0 : 1)" aria-label="Helpful" title="Helpful">
              <ng-icon name="lucideThumbsUp" size="15" aria-hidden="true" />
            </button>
            <button type="button" class="act" [class.on]="turn().rating === -1" [attr.aria-pressed]="turn().rating === -1" (click)="rate.emit(turn().rating === -1 ? 0 : -1)" aria-label="Not helpful" title="Not helpful">
              <ng-icon name="lucideThumbsDown" size="15" aria-hidden="true" />
            </button>
          }
          @if (last()) {
            <button type="button" class="act" (click)="retry.emit()" aria-label="Ask again" title="Ask again">
              <ng-icon name="lucideRotateCcw" size="15" aria-hidden="true" />
            </button>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: var(--s3); }
    .avatar { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--duty-tint); color: var(--duty-hover); }
    .body { min-width: 0; padding-top: 3px; }
    .status { display: flex; align-items: center; gap: 10px; margin: 0; color: var(--ink-3); font-size: 14.5px; }
    .dots { display: inline-flex; gap: 4px; }
    .dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--duty); animation: pulse 1.2s ease-in-out infinite; }
    .dots i:nth-child(2) { animation-delay: 0.15s; }
    .dots i:nth-child(3) { animation-delay: 0.3s; }
    @keyframes pulse { 0%, 80%, 100% { opacity: 0.25; transform: scale(0.8); } 40% { opacity: 1; transform: scale(1); } }
    .note { margin: var(--s2) 0 0; color: var(--ink-3); font-size: 13.5px; }
    .err { display: flex; align-items: center; gap: var(--s2); flex-wrap: wrap; margin-top: var(--s2); padding: 10px var(--s3); border: 1px solid var(--line); border-radius: var(--r2); background: var(--danger-tint); color: var(--ink); font-size: 14px; }
    .err ng-icon { color: var(--danger); }
    .err .btn { margin-left: auto; }
    .sources { margin-top: var(--s4); }
    h3 { margin: 0 0 var(--s2); color: var(--ink-3); font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
    ol { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--s2); margin: 0; padding: 0; list-style: none; }
    li { position: relative; display: flex; border-radius: var(--r2); transition: box-shadow var(--dur-2) var(--ease-out); }
    li.flash { box-shadow: 0 0 0 2px var(--duty); }
    .n { position: absolute; top: 10px; left: 10px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--well); border: 1px solid var(--line); color: var(--ink-2); font: 600 11px/1 var(--font-mono); }
    .card {
      display: flex; flex-direction: column; gap: 6px; width: 100%; padding: 10px var(--s3) 10px 40px; border: 1px solid var(--line); border-radius: var(--r2);
      background: var(--raise); color: var(--ink); text-decoration: none; box-shadow: var(--neu-raised);
    }
    a.card { transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out); }
    a.card:active { box-shadow: var(--neu-pressed); transform: none; }
    .open ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      a.card:hover { border-color: var(--line-strong); box-shadow: var(--neu-raised-hover); transform: translateY(-2px); }
      a.card:hover .open { color: var(--duty-hover); }
      a.card:hover .open ng-icon { transform: translate(2px, -2px); }
      a.card:active { box-shadow: var(--neu-pressed); transform: none; }
    }
    a.card:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .title { font-size: 14px; font-weight: 500; line-height: 1.4; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--s2); color: var(--ink-3); font-size: 12px; }
    .ref { font-family: var(--font-mono); font-weight: 600; }
    .pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border-radius: 999px; background: var(--well); color: var(--ink-2); }
    .open { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; transition: color var(--dur-1) var(--ease-out); }
    .related { margin: var(--s2) 0 0; color: var(--ink-3); font-size: 13px; line-height: 1.5; }
    .related a { color: var(--ink-2); }
    .ticket { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s2) var(--s3); margin-top: var(--s3); padding: 10px var(--s3); border: 1px solid var(--line); border-radius: var(--r2); background: var(--raise); color: var(--ink-2); font-size: 14px; box-shadow: var(--neu-raised); }
    .ticket .btn { margin-left: auto; }
    .actions { display: flex; gap: 6px; margin: var(--s2) 0 0; }
    .act {
      display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: var(--r1); background: transparent; color: var(--ink-3); cursor: pointer;
      box-shadow: var(--neu-key);
      transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .act ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .act:active { box-shadow: var(--neu-pressed); transform: scale(0.97); }
    /* a rating you gave stays latched down */
    .act.on { color: var(--duty-hover); background: var(--duty-tint); box-shadow: var(--neu-latched); }
    .act:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    @media (hover: hover) {
      .act:not(.on):hover { background: var(--raise); color: var(--ink); transform: translateY(-1px); }
      .act:hover ng-icon { transform: scale(1.1); }
      .act:active { transform: scale(0.97); }
    }
    @media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: 0.7; } }
  `,
})
export class TurnComponent {
  protected readonly ticketSystem = inject(TicketSystemService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly turn = input.required<Turn>();
  readonly last = input(false);
  readonly copied = input(false);
  /** The organisation has a ticket system to open. */
  readonly canRaise = input(false);
  /** A citation chip was clicked: this source card flashes. */
  readonly flash = input<string | null>(null);
  readonly cited = output<string>();
  readonly copy = output<void>();
  readonly rate = output<-1 | 0 | 1>();
  readonly retry = output<void>();
  readonly ticket = output<void>();

  protected readonly settled = computed(() => ['done', 'stopped'].includes(this.turn().phase ?? ''));
  protected readonly count = computed(() => {
    const n = this.turn().sources?.length ?? 0;
    return n === 1 ? '1 source' : `${n} sources`;
  });
  /** Cited sources in the order the answer cites them; while streaming, those cited so far. */
  protected readonly numbered = computed(() => {
    const all = this.turn().sources ?? [];
    return citedRefs(this.turn().content, all.map((s) => s.ref)).map((ref) => all.find((s) => s.ref === ref)).filter((s): s is StreamSource => !!s);
  });
  protected readonly related = computed(() => {
    const cited = new Set(this.numbered().map((s) => s.ref));
    return (this.turn().sources ?? []).filter((s) => !cited.has(s.ref)).slice(0, 3);
  });

  constructor() {
    effect(() => {
      const ref = this.flash();
      if (ref) queueMicrotask(() => this.host.nativeElement.querySelector(`[data-ref="${CSS.escape(ref)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    });
  }

  protected show(ref: string): void {
    this.cited.emit(ref);
  }
}
