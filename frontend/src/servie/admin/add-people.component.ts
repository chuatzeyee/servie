import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccessProfileSummary } from '@app/core/models';
import { AccessService } from '@app/features/admin/access.service';
import { parseErrorDetail } from '@app/features/admin/admin-error.util';
import { pageUrl } from '@app/core/edition';
import { HostedService } from './hosted.service';
import { EMPTY, Row, isFilled, peopleIn, toSend, wrongWith } from './people-rows';

/** Admin, People: adding people by e-mail address, in place of accounts that wait for approval. The People tab gives it its frame. */
@Component({
  selector: 'app-add-people',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="intro">Each person signs in with the Google account of the address you give. Servie sends no e-mail, so send them this link.</p>
    <label class="l" for="sign-in-link">Link to sign in</label>
    <div class="link">
      <input #field id="sign-in-link" class="input" readonly [value]="link" (focus)="field.select()" />
      <button type="button" class="btn" (click)="copy(field)">{{ copied() ? 'Copied' : 'Copy' }}</button>
    </div>

    <form (ngSubmit)="add()" novalidate>
      <h3>Who to add</h3>
      <p class="hint">You can paste a whole list of addresses into the first field.</p>
      @for (row of rows(); track $index; let i = $index) {
        <div class="person">
          <input class="input mail" type="email" [name]="'email' + i" [ngModel]="row.email" (ngModelChange)="set(i, { email: $event })" (paste)="paste($event, i)"
            [attr.aria-label]="'E-mail address of person ' + (i + 1)" placeholder="E-mail address" maxlength="254" autocomplete="off" autocapitalize="off" spellcheck="false" />
          <input class="input" [name]="'name' + i" [ngModel]="row.full_name" (ngModelChange)="set(i, { full_name: $event })"
            [attr.aria-label]="'Name of person ' + (i + 1)" placeholder="Name" maxlength="120" autocomplete="off" />
          <select class="input" [name]="'profile' + i" [ngModel]="row.profile_id" (ngModelChange)="set(i, { profile_id: $event })" [attr.aria-label]="'Access profile of person ' + (i + 1)">
            <option [ngValue]="null">Default profile</option>
            @for (p of profiles(); track p.id) {<option [ngValue]="p.id">{{ p.name }}</option>}
          </select>
          @if (rows().length > 1) {
            <button type="button" class="drop" [attr.aria-label]="'Leave out person ' + (i + 1)" (click)="drop(i)">Leave out</button>
          }
        </div>
      }
      @if (error()) {<p class="wrong" role="alert">{{ error() }}</p>}
      @if (done()) {<p class="done" role="status">{{ done() }}</p>}
      <div class="acts">
        <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ busy() ? 'Adding' : 'Add' }}</button>
        <button type="button" class="btn btn-ghost" (click)="more()">Another person</button>
      </div>
    </form>
  `,
  styles: `
    .intro { margin: 0 0 var(--s4); color: var(--ink-2); font-size: 15px; line-height: 1.5; }
    .hint { margin: 0 0 var(--s1); color: var(--ink-3); font-size: 14.5px; line-height: 1.5; }
    .l { display: block; margin-bottom: 6px; color: var(--ink); font-size: 14.5px; font-weight: 550; }
    .input { height: 44px; padding-block: 0; font-size: 15px; }
    .link { display: flex; gap: var(--s2); }
    .link .input { flex: 1; min-width: 0; }
    .link .btn { flex: none; min-width: 88px; min-height: 44px; }
    h3 { color: var(--ink); font-size: 15.5px; font-weight: 600; }
    form { display: grid; gap: var(--s2); margin-top: var(--s5); }
    .person { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--s2); padding-bottom: var(--s3); border-bottom: 1px solid var(--line); }
    .person .mail { grid-column: 1 / -1; }
    .drop { justify-self: start; min-height: 32px; padding: 0; border: 0; background: none; color: var(--ink-3); font: inherit; font-size: 14px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s2); padding-top: var(--s2); }
    .wrong, .done { margin: 0; padding: var(--s2) var(--s3); border-radius: var(--r2); font-size: 14.5px; line-height: 1.5; }
    .wrong { background: var(--danger-tint); color: var(--danger); }
    .done { background: var(--green-tint); color: var(--ok); }
    @media (hover: hover) { .drop:hover { color: var(--ink); } }
    @media (pointer: coarse) { .drop { min-height: 44px; } }
  `,
})
export class AddPeopleComponent implements OnInit {
  private readonly hosted = inject(HostedService);
  private readonly access = inject(AccessService);
  readonly added = output<void>();

  protected readonly link = pageUrl('/');
  protected readonly rows = signal<readonly Row[]>([EMPTY]);
  protected readonly profiles = signal<AccessProfileSummary[]>([]);
  protected readonly busy = signal(false);
  protected readonly copied = signal(false);
  protected readonly error = signal('');
  protected readonly done = signal('');

  async ngOnInit(): Promise<void> {
    try {
      this.profiles.set(await this.access.listProfiles());
    } catch {
      // everybody gets the default profile, and it can be changed in the list
    }
  }

  protected set(at: number, changes: Partial<Row>): void {
    this.rows.update((rows) => rows.map((row, i) => (i === at ? { ...row, ...changes } : row)));
    this.error.set('');
    this.done.set('');
  }

  protected more(): void {
    this.rows.update((rows) => [...rows, EMPTY]);
  }

  protected drop(at: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== at));
    this.error.set('');
  }

  /** A pasted list becomes a row for each person; one address is an ordinary paste. */
  protected paste(event: ClipboardEvent, at: number): void {
    const people = peopleIn(event.clipboardData?.getData('text') ?? '');
    if (people.length < 2) return;
    event.preventDefault();
    this.rows.update((rows) => [...rows.slice(0, at), ...people, ...rows.slice(at + 1).filter(isFilled)]);
  }

  protected async add(): Promise<void> {
    if (this.busy()) return;
    const wrong = wrongWith(this.rows());
    if (wrong) return this.error.set(wrong);
    const people = toSend(this.rows());
    this.busy.set(true);
    this.error.set('');
    try {
      await this.hosted.addPeople(people);
      this.rows.set([EMPTY]);
      this.done.set(`${people.length === 1 ? people[0].full_name : `${people.length} people`} can sign in now.`);
      this.added.emit();
    } catch (error) {
      this.error.set(parseErrorDetail(error) ?? 'Nobody was added. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected copy(field: HTMLInputElement): void {
    field.select(); // for the keyboard, where the browser keeps the clipboard to itself
    navigator.clipboard?.writeText(this.link).then(() => this.copied.set(true), () => this.copied.set(false));
  }
}
