import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy, lucideMail, lucidePaperclip, lucideRotateCcw } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { copyText } from './clipboard';
import { mailtoUrl } from './report-model';

type Part = 'subject' | 'body';
/** A user edit, remembered against the generated text it replaced. */
interface Edit {
  base: string;
  text: string;
}

const FEEDBACK_MS = 2500;
/** Windows caps a mailto: hand-off near 2,000 characters; past that Outlook may cut the body short. */
const MAILTO_SAFE_LENGTH = 2000;
const LABEL: Record<Part, string> = { subject: 'Subject', body: 'Body' };

/** The weekly email: editable subject and body prefilled from the report, copy buttons and an Outlook hand-off. */
@Component({
  selector: 'app-report-email',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideCheck, lucideCopy, lucideMail, lucidePaperclip, lucideRotateCcw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="email" aria-labelledby="email-title">
      <header>
        <h2 id="email-title">{{ org.words().weekly_heading }}</h2>
        <p class="sub">Filled in from the report. Your edits stay until you change the period or teams.</p>
      </header>

      <div class="field">
        <div class="label-row">
          <label for="report-subject">Subject</label>
          <button type="button" class="btn btn-sm copy" (click)="copy('subject')">
            <ng-icon [name]="copied() === 'subject' ? 'lucideCheck' : 'lucideCopy'" size="14" aria-hidden="true" />
            {{ copied() === 'subject' ? 'Copied' : 'Copy subject' }}
          </button>
        </div>
        <textarea #subjectField id="report-subject" class="input subject" rows="1" spellcheck="true" [value]="draftSubject()"
          (keydown.enter)="$event.preventDefault()" (input)="edit('subject', subjectField.value)"></textarea>
      </div>

      <div class="field">
        <div class="label-row">
          <label for="report-body">Body</label>
          <button type="button" class="btn btn-sm copy" (click)="copy('body')">
            <ng-icon [name]="copied() === 'body' ? 'lucideCheck' : 'lucideCopy'" size="14" aria-hidden="true" />
            {{ copied() === 'body' ? 'Copied' : 'Copy body' }}
          </button>
        </div>
        <textarea #bodyField id="report-body" class="input body" rows="16" spellcheck="true" [value]="draftBody()"
          (input)="edit('body', bodyField.value)"></textarea>
      </div>

      <div class="send">
        <div class="actions">
          <a class="btn btn-primary outlook" [href]="mailto()">
            <ng-icon name="lucideMail" size="16" aria-hidden="true" />Open in Outlook
          </a>
          <!-- always in the layout, so the form never shifts on the first keystroke -->
          <button type="button" class="btn btn-ghost reset" [class.shown]="edited()" [attr.aria-hidden]="!edited()"
            [tabindex]="edited() ? 0 : -1" (click)="reset()">
            <ng-icon name="lucideRotateCcw" size="15" aria-hidden="true" />Reset to generated text
          </button>
        </div>
        <p class="hint">
          <ng-icon name="lucidePaperclip" size="14" aria-hidden="true" />
          <span>Opens a new message with this subject and body. Attach <span class="file">@for (part of attachmentParts(); track $index) {@if (!$first) {_<wbr />}{{ part }}}</span>
            yourself: download it, or choose Copy image and paste it in.{{ tooLong() ? ' This body is long: if Outlook cuts it short, use Copy body.' : '' }}</span>
        </p>
        @if (message()) {<p class="status" aria-hidden="true" [class.fail]="failed()">{{ message() }}</p>}
      </div>
      <p class="visually-hidden" role="status">{{ message() }}</p>
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .email {
      display: flex; flex-direction: column; gap: var(--s4); padding: var(--ta-pad);
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
    }
    h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; line-height: 1.3; }
    .sub { margin: 2px 0 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.4; }
    .field { display: grid; gap: var(--s1); }
    .label-row { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); }
    label { color: var(--ink-2); font-size: var(--t-small); font-weight: 600; }
    .input { font-size: var(--t-body); padding: 9px 12px; border-radius: var(--ta-ctl-r); line-height: 1.5; }
    .subject { resize: none; field-sizing: content; min-height: var(--ctl-h-lg, 44px); max-height: 5.5lh; overflow-wrap: anywhere; }
    .body { min-height: 280px; max-height: 60vh; resize: vertical; line-height: 1.6; field-sizing: content; }
    .btn { gap: var(--s1); white-space: nowrap; }
    .copy { min-width: 128px; }
    .send { display: grid; gap: var(--s2); padding-top: var(--s4); border-top: 1px solid var(--line); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); }
    .reset { opacity: 0; visibility: hidden; transition: opacity var(--dur-2, 240ms) var(--ease-out, ease-out), visibility 0s linear var(--dur-2, 240ms); }
    .reset.shown { opacity: 1; visibility: visible; transition-delay: 0s; }
    .hint { display: flex; gap: var(--s1); margin: 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.5; }
    .hint ng-icon { flex: none; margin-top: 2px; }
    .file { color: var(--ink-2); font-family: var(--font-mono); font-size: 12px; }
    .status { margin: 0; color: var(--ok); font-size: var(--t-small); font-weight: 500; }
    .status.fail { color: var(--warn); }
    @media (max-width: 1000px) { .input { font-size: 16px; } }
    @media (pointer: coarse) { .btn { min-height: 44px; } }
    /* phones: the draft grows with its text (no scroll box inside the page), actions span the card */
    @media (max-width: 720px) {
      .email { padding: var(--s4); }
      .body { max-height: none; resize: none; }
      .actions .btn { flex: 1 1 100%; }
      .reset:not(.shown) { display: none; }
    }
  `,
})
export class EmailDraftComponent {
  protected readonly org = inject(OrgProfileService);
  /** Generated subject and body (`report.email`). */
  readonly subject = input.required<string>();
  readonly body = input.required<string>();
  /** The PNG filename the user should attach. */
  readonly attachment = input.required<string>();

  private readonly subjectField = viewChild.required<ElementRef<HTMLTextAreaElement>>('subjectField');
  private readonly bodyField = viewChild.required<ElementRef<HTMLTextAreaElement>>('bodyField');

  private readonly edits = signal<Record<Part, Edit | null>>({ subject: null, body: null });
  /** The edit stands only while the generated text it replaced is still current. */
  protected readonly draftSubject = computed(() => this.current('subject', this.subject()));
  protected readonly draftBody = computed(() => this.current('body', this.body()));
  protected readonly edited = computed(
    () => this.draftSubject() !== this.subject() || this.draftBody() !== this.body(),
  );
  protected readonly mailto = computed(() => mailtoUrl(this.draftSubject(), this.draftBody()));
  /** Filename pieces, so the hint can wrap at underscores rather than mid-word. */
  protected readonly attachmentParts = computed(() => this.attachment().split('_'));
  protected readonly tooLong = computed(() => this.mailto().length > MAILTO_SAFE_LENGTH);

  protected readonly copied = signal<Part | null>(null);
  protected readonly failed = signal(false);
  protected readonly message = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected edit(part: Part, text: string): void {
    const base = part === 'subject' ? this.subject() : this.body();
    this.edits.update((e) => ({ ...e, [part]: { base, text } }));
  }

  protected reset(): void {
    this.edits.set({ subject: null, body: null });
  }

  protected async copy(part: Part): Promise<void> {
    const field = part === 'subject' ? this.subjectField() : this.bodyField();
    const text = part === 'subject' ? this.draftSubject() : this.draftBody();
    const ok = await copyText(text, field.nativeElement);
    this.copied.set(ok ? part : null);
    this.failed.set(!ok);
    this.message.set(ok ? `${LABEL[part]} copied` : 'Could not copy. Select the text and press Ctrl+C');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.copied.set(null);
      if (ok) this.message.set('');
    }, FEEDBACK_MS);
  }

  private current(part: Part, generated: string): string {
    const e = this.edits()[part];
    return e && e.base === generated ? e.text : generated;
  }
}
