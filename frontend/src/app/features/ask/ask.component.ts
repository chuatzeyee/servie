import { HttpClient, HttpDownloadProgressEvent, HttpErrorResponse, HttpEventType } from '@angular/common/http';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, inject, signal, viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDown, lucideArrowLeftRight, lucideArrowUp, lucideChartColumn, lucideKeyRound, lucideLaptop, lucideLifeBuoy,
  lucideMail, lucidePackage, lucidePlus, lucideSmartphone, lucideSquare,
} from '@ng-icons/lucide';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { SseReader } from './chat-stream';
import { ChatInsightsComponent, ChatStatus } from './insights.component';
import { Turn, TurnComponent } from './turn.component';
import { BRAND, storageKey } from '../../core/edition';

const STORE_KEY = storageKey('ithelp_v1');
const HISTORY_TURNS = 8; // what the API takes
const MAX_CHARS = 1000;
const FOLLOW_SLACK = 140; // px from the bottom that still counts as following the answer
// each begins with the question at its place in the organisation's words
const TOPICS = [
  { icon: 'lucideKeyRound', label: 'Accounts and tokens' },
  { icon: 'lucideSmartphone', label: 'Sign-in and MFA' },
  { icon: 'lucideLaptop', label: 'Laptops and PCs' },
  { icon: 'lucideMail', label: 'Email and calendar' },
  { icon: 'lucideArrowLeftRight', label: 'Moving files' },
  { icon: 'lucidePackage', label: 'Software' },
];

let keys = 0;
const nextKey = () => `t${Date.now().toString(36)}${(keys++).toString(36)}`;

/**
 * IT help: a chatbot for staff IT questions, answered from the IT knowledge base and resolved
 * tickets. Answers stream in as they are written (POST /api/chatbot/ask/stream, server-sent events)
 * with numbered citations and source cards. The conversation survives navigation (session storage);
 * managers get insights and the knowledge-base import.
 */
@Component({
  selector: 'app-ask',
  standalone: true,
  imports: [NgIcon, TurnComponent, ChatInsightsComponent],
  providers: [provideIcons({ lucideArrowDown, lucideArrowLeftRight, lucideArrowUp, lucideChartColumn, lucideKeyRound, lucideLaptop, lucideLifeBuoy, lucideMail, lucidePackage, lucidePlus, lucideSmartphone, lucideSquare })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'stop()' },
  template: `
    <div class="page">
    <header class="bar">
      <div class="who">
        <h1>IT help</h1>
        @if (status(); as s) {<p class="sub">Answers from {{ s.articles }} knowledge articles and past tickets</p>}
      </div>
      <div class="tools">
        @if (turns().length) {
          <button class="btn btn-ghost" type="button" (click)="newChat()" [disabled]="busy()" aria-label="New chat" title="New chat"><ng-icon name="lucidePlus" size="16" aria-hidden="true" /><span class="lbl">New chat</span></button>
        }
        @if (status()?.can_import) {
          <button class="btn btn-ghost" type="button" (click)="insights.set(true)" aria-label="Insights" title="Insights"><ng-icon name="lucideChartColumn" size="16" aria-hidden="true" /><span class="lbl">Insights</span></button>
        }
      </div>
    </header>

    @if (!turns().length) {
      <section class="welcome">
        <div class="mark" aria-hidden="true"><ng-icon name="lucideLifeBuoy" size="26" /></div>
        <h2>What do you need help with?</h2>
        <p>Describe the problem in your own words. Answers come from the {{ org.profile().short_name }} knowledge base, with a link to every article used.</p>
        <div class="topics">
          @for (t of topics; track t.label) {
            @let q = org.words().questions[$index];
            <button type="button" class="topic" (click)="ask(q)">
              <span class="ic"><ng-icon [name]="t.icon" size="18" aria-hidden="true" /></span>
              <span class="tl">{{ t.label }}</span>
              <span class="tq">{{ q }}</span>
            </button>
          }
        </div>
      </section>
    } @else {
      <ol class="thread">
        @for (t of turns(); track t.key; let i = $index) {
          @if (t.role === 'user') {
            <li class="q"><p>{{ t.content }}</p></li>
          } @else {
            <li class="a">
              <app-turn [turn]="t" [last]="i === turns().length - 1" [copied]="copied() === t.key" [canRaise]="!!status()?.servicenow_url" [flash]="flash()?.key === t.key ? flash()!.ref : null"
                (cited)="flashSource(t.key, $event)" (copy)="copy(t)" (rate)="rate(t, $event)" (retry)="retry(t)" (ticket)="raiseTicket(t)" />
            </li>
          }
        }
      </ol>
    }

    <div class="dock">
      @if (!following() && busy()) {
        <button type="button" class="jump" (click)="jumpDown()"><ng-icon name="lucideArrowDown" size="15" aria-hidden="true" />Latest</button>
      }
      <form class="composer" [class.focus]="focused()" (submit)="$event.preventDefault(); ask(draft())">
        <textarea #box rows="1" [attr.maxlength]="maxChars" placeholder="Ask about an IT problem" aria-label="Your question"
          [value]="draft()" (input)="onInput($event)" (keydown.enter)="onEnter($event)" (focus)="focused.set(true)" (blur)="focused.set(false)"></textarea>
        @if (busy()) {
          <button class="send stop" type="button" (click)="stop()" aria-label="Stop" title="Stop (Esc)"><ng-icon name="lucideSquare" size="14" aria-hidden="true" /></button>
        } @else {
          <button class="send" type="submit" [disabled]="!draft().trim()" aria-label="Send" title="Send (Enter)"><ng-icon name="lucideArrowUp" size="18" aria-hidden="true" /></button>
        }
      </form>
      <p class="fine">
        @if (draft().length > maxChars - 200) {<span class="count">{{ draft().length }} of {{ maxChars }}</span>}
        IT help can be wrong, so check the linked article before you change any settings. Press Shift+Enter for a new line.
      </p>
    </div>
    </div>
    <p class="visually-hidden" aria-live="polite">{{ announce() }}</p>

    <app-chat-insights [open]="insights()" [status]="status()" (closed)="insights.set(false)" (imported)="loadStatus()" />
  `,
  styles: `
    /* the host stays display: block (the global page-enter rule sets it); .page is the column */
    :host { --pad: var(--s6); }
    .page { display: flex; flex-direction: column; max-width: 860px; margin: 0 auto; min-height: calc(100dvh - 2 * var(--pad)); }
    .bar {
      position: sticky; top: calc(-1 * var(--pad)); z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: var(--s3);
      margin: calc(-1 * var(--pad)) 0 0; padding: var(--pad) 0 var(--s3);
    }
    /* a frosted band across the whole content area (the main area clips it), not a box the column's width */
    .bar::before, .dock::before { content: ''; position: absolute; inset: 0 -100vmax; z-index: -1; pointer-events: none; }
    .bar::before { background: color-mix(in srgb, var(--void) 82%, transparent); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border-bottom: 1px solid var(--line-soft); }
    .dock::before { bottom: -48px; background: linear-gradient(to bottom, transparent, var(--void) 28px); } /* down past the edge: no sliver above the phone nav */
    h1 { margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.2; }
    .sub { margin: 2px 0 0; color: var(--ink-3); font-size: 13.5px; }
    .tools { display: flex; gap: var(--s1); flex: none; }
    .welcome { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: var(--s6) 0; }
    .mark { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 16px; background: var(--duty-tint); color: var(--duty-hover); }
    .welcome h2 { margin: var(--s4) 0 var(--s2); font-size: 26px; font-weight: 650; letter-spacing: -0.02em; }
    .welcome > p { max-width: 520px; margin: 0 0 var(--s5); color: var(--ink-3); font-size: 15px; line-height: 1.55; }
    .topics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s2); width: 100%; text-align: left; }
    .topic {
      text-align: left; display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: var(--s3); row-gap: 4px; align-items: start;
      padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r2); background: var(--raise); color: var(--ink); font: inherit; cursor: pointer;
      box-shadow: var(--neu-raised);
      transition: border-color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out);
    }
    .topic:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .topic:active { box-shadow: var(--neu-pressed); transform: none; transition-duration: 60ms; }
    @media (hover: hover) {
      .topic:hover { border-color: var(--line-strong); background: var(--panel); box-shadow: var(--neu-raised-hover); transform: translateY(-2px); }
      .topic:hover .ic ng-icon { transform: scale(1.1); }
      .topic:active { box-shadow: var(--neu-pressed); transform: none; }
    }
    .ic {
      grid-row: span 2; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; background: var(--well); color: var(--ink-2);
      box-shadow: var(--neu-inset);
    }
    .ic ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .tl { font-size: 13.5px; font-weight: 600; }
    .tq { color: var(--ink-3); font-size: 13px; line-height: 1.4; }
    .thread { flex: 1; display: flex; flex-direction: column; gap: var(--s5); margin: 0; padding: var(--s4) 0 var(--s5); list-style: none; }
    .q { align-self: flex-end; max-width: 82%; }
    .q p { margin: 0; padding: 10px var(--s4); border-radius: 16px 16px 4px 16px; background: var(--duty-tint); color: var(--ink); font-size: 15.5px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }
    /* sticky offsets count from inside the scroller's padding, so the dock reaches into the bottom
       padding (as the bar does at the top) to sit flush with the edge, or above the phone's nav bar */
    .dock {
      position: sticky; bottom: calc(-1 * var(--pad)); z-index: 2; display: flex; flex-direction: column; align-items: center;
      margin-bottom: calc(-1 * var(--pad)); padding: var(--s4) 0 calc(var(--s3) + var(--pad));
    }
    .jump {
      position: absolute; top: -18px; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px;
      border: 1px solid var(--line-strong); border-radius: 999px; background: var(--panel); color: var(--ink-2); font: inherit; font-size: 13px; cursor: pointer;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
      transition: color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .jump ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .jump:active { transform: scale(0.97); }
    @media (hover: hover) {
      .jump:hover { color: var(--ink); border-color: var(--ring); }
      .jump:hover ng-icon { transform: translateY(2px); }
    }
    .composer {
      display: flex; align-items: flex-end; gap: var(--s2); width: 100%; padding: 8px 8px 8px var(--s4);
      border: 1px solid var(--line-strong); border-radius: 18px; background: var(--well); box-shadow: var(--neu-inset);
      transition: border-color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    /* the pilot light comes on, as in every .input */
    .composer.focus { border-color: var(--ring); background: var(--panel); box-shadow: var(--neu-inset), var(--neu-glow); }
    textarea {
      flex: 1; min-height: 24px; max-height: 200px; margin: 6px 0; padding: 0; border: 0; outline: 0; resize: none; overflow-y: auto;
      background: transparent; color: var(--ink); font: inherit; font-size: 15.5px; line-height: 1.5;
    }
    textarea::placeholder { color: var(--ink-4); }
    .send {
      display: grid; place-items: center; flex: none; width: 36px; height: 36px; border: 0; border-radius: 50%;
      background: var(--duty); color: var(--duty-ink); cursor: pointer; box-shadow: var(--neu-key);
      transition: background-color var(--dur-1) var(--ease-out), opacity var(--dur-1) var(--ease-out),
        box-shadow var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .send ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .send:active:not(:disabled) { box-shadow: var(--neu-pressed); transform: scale(0.97); }
    .send:disabled { opacity: 0.35; cursor: default; box-shadow: none; }
    .send.stop { background: var(--ink); color: var(--void); }
    .send:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (hover: hover) {
      .send:not(:disabled):hover { transform: translateY(-1px); }
      .send:not(:disabled):not(.stop):hover { background: var(--duty-hover); }
      .send:not(:disabled):not(.stop):hover ng-icon { transform: translateY(-2px); }
      .send:active:not(:disabled) { transform: scale(0.97); }
    }
    .fine { margin: var(--s2) 0 0; color: var(--ink-3); font-size: 12px; text-align: center; }
    .count { margin-right: var(--s2); color: var(--warn); font-family: var(--font-mono); }
    @media (max-width: 1000px) {
      :host { --pad: var(--s5); }
      .page { min-height: calc(100dvh - var(--mobile-top-h) - var(--above-nav) - 2 * var(--pad)); }
      .topics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 600px) {
      :host { --pad: var(--s4); }
      .topics { grid-template-columns: minmax(0, 1fr); }
      .sub, .tools .lbl { display: none; }
      .tools .btn { padding: 6px 10px; }
      .q { max-width: 92%; }
      .fine { display: none; }
    }
  `,
})
export class AskComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly http = inject(HttpClient);
  protected readonly org = inject(OrgProfileService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  protected readonly topics = TOPICS;
  protected readonly maxChars = MAX_CHARS;
  protected readonly status = signal<ChatStatus | null>(null);
  protected readonly turns = signal<Turn[]>(restore());
  protected readonly draft = signal('');
  protected readonly focused = signal(false);
  protected readonly insights = signal(false);
  protected readonly following = signal(true);
  protected readonly copied = signal<string | null>(null);
  protected readonly flash = signal<{ key: string; ref: string } | null>(null);
  protected readonly announce = signal('');
  protected readonly busy = computed(() => this.turns().some((t) => t.phase === 'searching' || t.phase === 'writing'));
  private stream: Subscription | null = null;
  private scroller: HTMLElement | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stream?.unsubscribe();
      this.scroller?.removeEventListener('scroll', this.onScroll);
    });
  }

  ngOnInit(): void {
    this.loadStatus();
    this.scroller = this.host.nativeElement.closest('main');
    this.scroller?.addEventListener('scroll', this.onScroll, { passive: true });
    if (this.turns().length) this.scrollDown(true);
    queueMicrotask(() => this.box()?.nativeElement.focus({ preventScroll: true }));
  }

  loadStatus(): void {
    this.api.get<ChatStatus>('/chatbot/status').subscribe({ next: (s) => this.status.set(s), error: () => this.status.set(null) });
  }

  // ---------- asking ----------

  protected ask(text: string): void {
    const question = text.trim().slice(0, MAX_CHARS);
    if (!question || this.busy()) return;
    const history = this.turns()
      .filter((t) => t.role === 'user' || t.phase === 'done')
      .slice(-HISTORY_TURNS)
      .map(({ role, content }) => ({ role, content }));
    const answerKey = nextKey();
    this.turns.update((ts) => [...ts, { key: nextKey(), role: 'user', content: question }, { key: answerKey, role: 'assistant', content: '', phase: 'searching' }]);
    this.draft.set('');
    this.resize();
    this.announce.set('');
    this.scrollDown(true);
    this.run(answerKey, question, history);
  }

  private run(key: string, question: string, history: { role: string; content: string }[]): void {
    const reader = new SseReader();
    let text = '';
    this.stream = this.http
      .post('/api/chatbot/ask/stream', { question, history }, { observe: 'events', reportProgress: true, responseType: 'text' })
      .subscribe({
        next: (ev) => {
          if (ev.type === HttpEventType.DownloadProgress) text = (ev as HttpDownloadProgressEvent).partialText ?? text;
          else if (ev.type === HttpEventType.Response) text = ev.body ?? text;
          else return;
          for (const e of reader.feed(text)) {
            if (e.event === 'sources') this.patch(key, { qid: e.data.id, sources: e.data.sources, phase: 'writing', matched: e.data.sources.length > 0 });
            else if (e.event === 'delta') this.patch(key, (t) => ({ content: t.content + e.data.text }));
            else if (e.event === 'done') this.finish(key, { phase: 'done', matched: e.data.matched });
            else if (e.event === 'error') this.finish(key, { phase: 'error', error: e.data.message });
          }
          this.scrollDown();
        },
        error: (e: unknown) => this.finish(key, { phase: 'error', error: message(e) }),
        complete: () => {
          const t = this.turns().find((x) => x.key === key);
          if (t && (t.phase === 'searching' || t.phase === 'writing')) this.finish(key, { phase: 'error', error: 'The answer was cut off. Try again.' });
        },
      });
  }

  protected stop(): void {
    if (!this.busy()) return;
    this.stream?.unsubscribe();
    const live = this.turns().find((t) => t.phase === 'searching' || t.phase === 'writing');
    if (live) this.finish(live.key, live.content ? { phase: 'stopped' } : { phase: 'error', error: 'You stopped before the answer came.' });
  }

  protected retry(turn: Turn): void {
    const ts = this.turns();
    const i = ts.findIndex((t) => t.key === turn.key);
    const question = ts[i - 1]?.role === 'user' ? ts[i - 1].content : '';
    if (!question || this.busy()) return;
    this.turns.set(ts.slice(0, i - 1));
    this.ask(question);
  }

  protected newChat(): void {
    this.stream?.unsubscribe();
    this.turns.set([]);
    persist([]);
    this.box()?.nativeElement.focus();
  }

  // ---------- answer actions ----------

  protected async copy(turn: Turn): Promise<void> {
    try {
      await navigator.clipboard.writeText(turn.content);
      this.copied.set(turn.key);
      setTimeout(() => this.copied() === turn.key && this.copied.set(null), 1800);
    } catch {
      this.announce.set('Your browser blocked copying. Select the answer and copy it yourself.');
    }
  }

  protected rate(turn: Turn, rating: -1 | 0 | 1): void {
    const before = turn.rating ?? 0;
    this.patch(turn.key, { rating });
    persist(this.turns());
    this.api.post('/chatbot/feedback', { id: turn.qid, rating }).subscribe({
      next: () => this.announce.set(rating === 1 ? 'Thanks, marked helpful.' : rating === -1 ? 'Thanks, marked not helpful.' : ''),
      error: () => this.patch(turn.key, { rating: before }),
    });
  }

  /**
   * Opens the portal's incident form filled with the question and what was suggested (or the portal's home when
   * the form is not configured), and copies the same text in case the portal does not fill it.
   */
  protected async raiseTicket(turn: Turn): Promise<void> {
    const ts = this.turns();
    const question = ts[ts.findIndex((t) => t.key === turn.key) - 1]?.content ?? '';
    const articles = turn.sources?.filter((s) => s.kind === 'kb').map((s) => s.ref) ?? [];
    const tried = turn.matched && articles.length ? `\nArticles suggested by IT help: ${articles.join(', ')}` : '';
    try {
      await navigator.clipboard.writeText(`${question}${tried}`);
      this.announce.set('Your question is copied. Paste it into the ticket description.');
    } catch {
      this.announce.set('');
    }
    const form = this.status()?.ticket_form;
    const url = form
      ? `${form.url}&sysparm_variable_values=${encodeURIComponent(JSON.stringify({ [form.field]: `${question}${tried}` }))}`
      : this.status()?.servicenow_url;
    if (url) window.open(url, '_blank', 'noopener');
  }

  protected flashSource(key: string, ref: string): void {
    this.flash.set({ key, ref });
    setTimeout(() => {
      const f = this.flash();
      if (f?.key === key && f.ref === ref) this.flash.set(null);
    }, 1600);
  }

  // ---------- composer and scrolling ----------

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
    this.resize();
  }

  protected onEnter(event: Event): void {
    const e = event as KeyboardEvent;
    if (e.shiftKey || e.isComposing) return;
    e.preventDefault();
    this.ask(this.draft());
  }

  private resize(): void {
    const el = this.box()?.nativeElement;
    if (!el) return;
    queueMicrotask(() => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    });
  }

  private readonly onScroll = (): void => {
    const s = this.scroller;
    if (s) this.following.set(s.scrollHeight - s.scrollTop - s.clientHeight < FOLLOW_SLACK);
  };

  protected jumpDown(): void {
    this.scrollDown(true);
  }

  private scrollDown(force = false): void {
    if (!force && !this.following()) return;
    requestAnimationFrame(() => {
      const s = this.scroller;
      if (s) s.scrollTop = s.scrollHeight;
      this.following.set(true);
    });
  }

  // ---------- state ----------

  private patch(key: string, change: Partial<Turn> | ((t: Turn) => Partial<Turn>)): void {
    this.turns.update((ts) => ts.map((t) => (t.key === key ? { ...t, ...(typeof change === 'function' ? change(t) : change) } : t)));
  }

  private finish(key: string, change: Partial<Turn>): void {
    this.patch(key, change);
    this.stream = null;
    persist(this.turns());
    this.announce.set(change.phase === 'error' ? change.error ?? '' : 'Answer ready.');
    this.scrollDown(); // the sources and actions appear now
  }
}

function restore(): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '[]') as Turn[];
    // an answer still streaming when the page was left cannot resume
    return saved.map((t) => (t.phase === 'searching' || t.phase === 'writing' ? { ...t, phase: t.content ? 'stopped' : 'error', error: 'The answer was interrupted. Ask again.' } : t));
  } catch {
    return [];
  }
}

function persist(turns: Turn[]): void {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(turns.slice(-40)));
  } catch {
    // storage full or blocked: the conversation still works, it just will not survive navigation
  }
}

function message(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 429) return 'Too many questions in a minute. Wait a moment and try again.';
    if (e.status === 0) return `Can't reach ${BRAND}. Check your connection and try again.`;
  }
  return "The answer didn't come through. Try again.";
}
