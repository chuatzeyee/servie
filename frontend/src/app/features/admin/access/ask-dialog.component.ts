import { ChangeDetectionStrategy, Component, ElementRef, signal, viewChild } from '@angular/core';
import { parseErrorDetail } from '../admin-error.util';
import { DIALOG_MOTION } from '../../shared/open-motion';

export interface Question {
  readonly title: string;
  readonly body?: string;
  /** Asks for a name; without it the dialog asks for a yes. */
  readonly field?: { readonly label: string; readonly value?: string };
  readonly action: string;
  readonly danger?: boolean;
  /** What to say when the server gives no reason. */
  readonly failed: string;
}

let nextId = 0;
const LONGEST = 60;

/** Asks for a name or a yes before something is made or deleted. It stays open while the act runs and says why it was
 *  refused, so that nothing typed is lost. The browser keeps the focus inside and gives it back. */
@Component({
  selector: 'app-ask-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog [attr.aria-labelledby]="id + '-title'" (cancel)="cancel($event)">
      @if (question(); as q) {
        <form (submit)="answer($event)">
          <h2 [id]="id + '-title'">{{ q.title }}</h2>
          @if (q.body) {<p>{{ q.body }}</p>}
          @if (q.field; as f) {
            <label [attr.for]="id + '-name'">{{ f.label }}</label>
            <input #name class="input" [id]="id + '-name'" [attr.maxlength]="longest" autocomplete="off" [value]="text()" (input)="text.set(name.value)" />
          }
          @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
          <div class="acts">
            <button #no type="button" class="btn btn-lg" [disabled]="busy()" (click)="close()">Cancel</button>
            <button type="submit" class="btn btn-lg" [class.btn-primary]="!q.danger" [class.btn-danger]="q.danger" [disabled]="busy() || (q.field && !text().trim())">{{ q.action }}</button>
          </div>
        </form>
      }
    </dialog>
  `,
  styles: [DIALOG_MOTION, `
    dialog {
      width: min(440px, calc(100vw - 32px)); padding: var(--s5); border: 1px solid var(--line-strong); border-radius: var(--r3);
      background: var(--panel); color: var(--ink); box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
    }
    dialog::backdrop { background: rgba(10, 8, 6, 0.6); }
    h2 { margin: 0; font-size: var(--t-h2); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    p { margin: var(--s2) 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.5; }
    label { display: block; margin: var(--s4) 0 var(--s1); color: var(--ink-2); font-size: 14px; }
    .input { height: 44px; padding-block: 0; }
    .error { color: var(--danger); font-size: 14px; }
    .acts { display: flex; justify-content: flex-end; gap: var(--s2); margin-top: var(--s5); }
    @media (max-width: 600px) { .acts .btn { flex: 1; } }
  `],
})
export class AskDialogComponent {
  protected readonly id = `ask-${nextId++}`;
  protected readonly longest = LONGEST;
  protected readonly question = signal<Question | null>(null);
  protected readonly text = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  private act: (name: string) => Promise<unknown> = async () => undefined;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly name = viewChild<ElementRef<HTMLInputElement>>('name');
  private readonly no = viewChild<ElementRef<HTMLButtonElement>>('no');

  /** `act` gets the name, tidied; what it throws shows in the dialog. */
  ask(question: Question, act: (name: string) => Promise<unknown>): void {
    this.act = act;
    this.question.set(question);
    this.text.set(question.field?.value ?? '');
    this.error.set('');
    this.dialog().nativeElement.showModal();
    // the form is drawn a moment later; Cancel has the focus, so that Enter never deletes
    setTimeout(() => {
      const field = this.name()?.nativeElement;
      (field ?? this.no()?.nativeElement)?.focus();
      field?.select();
    });
  }

  protected async answer(event: Event): Promise<void> {
    event.preventDefault();
    const question = this.question();
    const name = this.text().trim().replace(/\s+/g, ' ');
    if (!question || this.busy() || (question.field && !name)) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.act(name);
      this.close();
    } catch (err: unknown) {
      this.error.set(parseErrorDetail(err) ?? question.failed);
    } finally {
      this.busy.set(false);
    }
  }

  protected cancel(event: Event): void {
    event.preventDefault();
    if (!this.busy()) this.close();
  }

  protected close(): void {
    this.dialog().nativeElement.close(); // the question stays, since the dialog is still seen for a moment
  }
}
