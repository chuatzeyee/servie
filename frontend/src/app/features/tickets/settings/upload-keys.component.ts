import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCircleAlert, lucideCopy, lucidePlus, lucideRotateCw, lucideTriangleAlert } from '@ng-icons/lucide';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { AuthService } from '../../../core/auth.service';
import { OrgProfileService } from '../../../core/org-profile.service';
import { copyText } from '../reports/clipboard';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { ConfirmDialogComponent, askedAbout } from './confirm-dialog.component';
import {
  CreatedUploadKey, KEY_NAME_MAX, UploadKey, UploadKeysApi, keyErrorMessage, stampDay, stampTime, statusHint, statusLabel,
  validKeyName, withoutToken,
} from './upload-keys-api';

const FEEDBACK_MS = 2500;
const NAME_RULE = 'Give the key a name of 1 to 60 characters.';

/**
 * Settings > Data sources, admins only: the keys a scheduled job uses to upload ServiceNow exports.
 * A new key's token is shown once, until Done; the list never holds it.
 */
@Component({
  selector: 'app-upload-keys',
  standalone: true,
  imports: [FormsModule, NgIcon, EmptyStateComponent, ConfirmDialogComponent],
  providers: [provideIcons({ lucideCheck, lucideCircleAlert, lucideCopy, lucidePlus, lucideRotateCw, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (admin()) {
      <section class="card enter" aria-labelledby="keys-title">
        <header>
          <div class="titles">
            <h2 id="keys-title">Automatic uploads</h2>
            <p class="sub">Keys let a scheduled job upload {{ ticketSystem.exports() }}. A key works only for uploads and stops if the admin who made it is disabled.</p>
          </div>
          @if (!formOpen() && !created()) {
            <button #newButton type="button" class="btn" (click)="openForm()"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />New key</button>
          }
        </header>

        @if (formOpen()) {
          <form class="panel" (ngSubmit)="create()" (keydown.escape)="closeForm()">
            <label class="field" for="key-name">Key name</label>
            <div class="row">
              <input #nameField id="key-name" class="input" name="name" autocomplete="off" required [maxlength]="nameMax"
                [placeholder]="ticketSystem.named() ? 'e.g. ' + ticketSystem.name() + ' nightly sync' : 'e.g. Nightly sync'" [ngModel]="name()" (ngModelChange)="setName($event)" />
              <button type="submit" class="btn btn-primary" [disabled]="creating() || !nameOk()">{{ creating() ? 'Creating...' : 'Create key' }}</button>
              <button type="button" class="btn btn-ghost" [disabled]="creating()" (click)="closeForm()">Cancel</button>
            </div>
            @if (createError()) {<p class="error" role="alert">{{ createError() }}</p>}
          </form>
        }

        @if (created(); as k) {
          <div class="panel reveal">
            <p class="ready">Key <b>{{ k.name }}</b> created. @if (org.words().upload_key_setting; as name) {Paste it into <code>{{ name }}</code> in the sync job's env file.} @else {Paste it into the sync job's settings.}</p>
            <p class="warn" id="key-warn"><ng-icon name="lucideTriangleAlert" size="16" aria-hidden="true" />Copy it now. It will not be shown again.</p>
            <div class="row">
              <textarea #tokenField class="token" readonly rows="2" spellcheck="false" aria-label="New upload key" aria-describedby="key-warn"
                [value]="k.token" (focus)="tokenField.select()" (click)="tokenField.select()"></textarea>
              <button #copyButton type="button" class="btn btn-primary" aria-describedby="key-warn" (click)="copy()">
                <ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" size="16" aria-hidden="true" />{{ copied() ? 'Copied' : 'Copy' }}
              </button>
              <button type="button" class="btn btn-ghost" (click)="dismiss()">Done</button>
            </div>
            @if (copyError()) {<p class="error" role="alert">{{ copyError() }}</p>}
          </div>
        }

        @if (keys(); as list) {
          @if (list.length) {
            <table>
              <colgroup><col /><col class="c-made" /><col class="c-used" /><col class="c-state" /><col class="c-act" /></colgroup>
              <thead>
                <tr>
                  <th scope="col">Key</th><th scope="col">Created</th><th scope="col">Last used</th><th scope="col">Status</th>
                  <th scope="col"><span class="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                @for (k of list; track k.id) {
                  <tr [attr.data-status]="k.status">
                    <td class="key"><span class="name" [title]="k.name">{{ k.name }}</span></td>
                    <td class="made" [title]="'Created ' + time(k.created_at)">
                      <span class="day"><span class="tag">Created </span>{{ day(k.created_at) }}</span>
                      <span class="by"><span class="tag"> by </span>{{ k.created_by ?? 'Unknown' }}</span>
                    </td>
                    <td class="used">
                      @if (k.last_used_at; as used) {
                        <span class="tag">Last used </span>{{ time(used) }}
                      } @else {
                        <span class="never">Never used</span>
                      }
                    </td>
                    <td class="state"><span class="label" [title]="hint(k)">{{ label(k.status) }}</span></td>
                    <td class="act">
                      @if (k.status !== 'revoked') {
                        <button type="button" class="btn btn-sm btn-ghost" [attr.aria-label]="'Revoke ' + k.name" (click)="askRevoke(k)">Revoke</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <tk-empty-state title="No upload keys yet" [text]="'Create one for the scheduled ' + (ticketSystem.named() ? ticketSystem.name() + ' ' : '') + 'job.'" />
          }
        } @else if (loadError()) {
          <div class="failed" role="alert">
            <ng-icon name="lucideCircleAlert" size="20" aria-hidden="true" />
            <p>{{ loadError() }}</p>
            <button type="button" class="btn" (click)="load()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
          </div>
        } @else {
          <p class="visually-hidden" role="status">Loading upload keys...</p>
          <span class="skeleton sk" aria-hidden="true"></span>
        }
        <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
      </section>

      <app-settings-confirm [open]="!!pending()" title="Revoke this upload key?" confirmLabel="Revoke key" busyLabel="Revoking..."
        tone="danger" [busy]="revoking()" [error]="revokeError()" (confirmed)="confirmRevoke()" (cancelled)="cancelRevoke()">
        @if (asked(); as k) {
          <p class="dlg-name">{{ k.name }}</p>
          <p>Uploads with this key are refused from now on, so the scheduled job fails until it gets a new key. Tickets already uploaded stay. This cannot be undone.</p>
        }
      </app-settings-confirm>
    }
  `,
  styles: `
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--s4); padding: var(--ta-pad); min-width: 0; container: keys / inline-size; }
    .card:hover { border-color: var(--line); }
    header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--s2) var(--s4); }
    .titles { display: flex; flex: 1 1 320px; flex-direction: column; gap: 4px; min-width: 0; }
    h2 { font-size: var(--t-h2); font-weight: 600; }
    p { margin: 0; }
    .sub { max-width: 72ch; color: var(--ink-3); font-size: var(--t-small); line-height: 1.5; }
    .panel { display: flex; flex-direction: column; gap: var(--s2); padding: var(--s3) var(--s4); border: 1px solid var(--line); border-radius: var(--r2); background: var(--inset); box-shadow: var(--neu-inset); }
    .panel .field { margin: 0; }
    .reveal { border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
    .row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--s2); }
    .row .input { flex: 1 1 240px; width: auto; height: var(--ta-ctl-h); padding: 0 12px; border-radius: var(--ta-ctl-r); font-size: var(--t-small); }
    .ready { color: var(--ink-2); font-size: var(--t-small); line-height: 1.5; }
    .ready b { color: var(--ink); font-weight: 600; }
    code { color: var(--ink); font-family: var(--font-mono); font-size: 12.5px; }
    .warn { display: flex; align-items: center; gap: var(--s1); color: var(--warn); font-size: var(--t-small); font-weight: 600; }
    .token {
      flex: 1 1 320px; min-width: 0; min-height: var(--ta-ctl-h); margin: 0; padding: 7px 12px; resize: none; overflow: hidden;
      border: 1px solid var(--line-strong); border-radius: var(--ta-ctl-r); background: var(--well); color: var(--ink);
      font: 500 14px/1.45 var(--font-mono); word-break: break-all;
      box-shadow: var(--neu-inset); transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    @supports (field-sizing: content) { .token { field-sizing: content; } }
    .token:focus { outline: none; border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .error { color: var(--danger); font-size: var(--t-small); }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--t-small); }
    .c-made { width: 140px; }
    .c-used { width: 168px; }
    .c-state { width: 104px; }
    .c-act { width: 92px; }
    th {
      padding: 0 var(--s2) 8px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap;
      color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em;
    }
    th:first-child, td:first-child { padding-left: 0; }
    td { padding: 12px var(--s2); border-bottom: 1px solid var(--line-soft); color: var(--ink-2); vertical-align: middle; line-height: 1.4; }
    tbody tr:last-child td { border-bottom: 0; }
    .name, .by { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .used { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name { color: var(--ink); font-weight: 500; }
    .day { display: block; color: var(--ink); white-space: nowrap; }
    .by { color: var(--ink-3); font-size: 12.5px; }
    .never { color: var(--ink-3); }
    .tag { display: none; }
    .label { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    .label::before { content: ''; flex: none; width: 7px; height: 7px; border-radius: 999px; background: var(--ok); }
    [data-status='inactive'] .label::before { background: var(--warn); }
    [data-status='revoked'] .label::before { background: var(--ink-4); }
    [data-status='revoked'] td, [data-status='revoked'] .name, [data-status='revoked'] .day { color: var(--ink-3); }
    .act { text-align: right; padding-right: 0; }
    /* narrow cards (phones, tablets in portrait): each key becomes a compact card */
    @container keys (max-width: 640px) {
      table, tbody { display: block; }
      colgroup, thead { display: none; }
      tr {
        display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 2px var(--s3);
        grid-template-areas: 'key state act' 'made made made' 'used used used'; padding: var(--s3) 0; border-bottom: 1px solid var(--line-soft);
      }
      tbody tr:last-child { border-bottom: 0; }
      td { display: block; padding: 0; border: 0; }
      .key { grid-area: key; }
      .state { grid-area: state; }
      .act { grid-area: act; }
      .made { grid-area: made; }
      .used { grid-area: used; white-space: normal; color: var(--ink-3); }
      .name { font-size: var(--t-body); }
      .day, .by { display: inline; color: var(--ink-3); font-size: var(--t-small); }
      .tag { display: inline; }
    }
    .failed { display: flex; align-items: center; gap: var(--s3); color: var(--danger); }
    .failed p { flex: 1; color: var(--ink-2); }
    .sk { height: 96px; border-radius: var(--r3); }
    .dlg-name { margin: 0 0 var(--s1); color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
  `,
})
export class UploadKeysComponent {
  protected readonly ticketSystem = inject(TicketSystemService);
  private readonly api = inject(UploadKeysApi);
  private readonly injector = inject(Injector);
  private readonly auth = inject(AuthService);
  protected readonly org = inject(OrgProfileService);
  protected readonly admin = computed(() => this.auth.can('admin', 'manage'));
  protected readonly nameMax = KEY_NAME_MAX;
  protected readonly day = stampDay;
  protected readonly time = stampTime;
  protected readonly label = statusLabel;
  protected readonly hint = statusHint;

  /** Null until the list arrives (and after a failed load). */
  protected readonly keys = signal<UploadKey[] | null>(null);
  protected readonly loadError = signal('');
  protected readonly formOpen = signal(false);
  protected readonly name = signal('');
  protected readonly nameOk = computed(() => validKeyName(this.name()));
  protected readonly creating = signal(false);
  protected readonly createError = signal('');
  /** The new key with its token, shown once until Done. */
  protected readonly created = signal<CreatedUploadKey | null>(null);
  protected readonly copied = signal(false);
  protected readonly copyError = signal('');
  protected readonly pending = signal<UploadKey | null>(null);
  protected readonly asked = askedAbout(this.pending);
  protected readonly revoking = signal(false);
  protected readonly revokeError = signal('');
  protected readonly announcement = signal('');

  private readonly nameField = viewChild<ElementRef<HTMLInputElement>>('nameField');
  private readonly tokenField = viewChild<ElementRef<HTMLTextAreaElement>>('tokenField');
  private readonly copyButton = viewChild<ElementRef<HTMLButtonElement>>('copyButton');
  private readonly newButton = viewChild<ElementRef<HTMLButtonElement>>('newButton');
  private copyTimer: ReturnType<typeof setTimeout> | undefined;
  private focusTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.copyTimer);
      clearTimeout(this.focusTimer);
    });
    // only admins may list keys: anyone else gets no card and sends no request
    if (this.admin()) this.load();
  }

  protected load(): void {
    this.loadError.set('');
    this.api.list().subscribe({
      next: (list) => this.keys.set(list),
      error: (e: unknown) => this.loadError.set(keyErrorMessage(e, 'Could not load the upload keys.')),
    });
  }

  protected openForm(): void {
    this.name.set('');
    this.createError.set('');
    this.formOpen.set(true);
    this.focusSoon(this.nameField);
  }

  protected closeForm(): void {
    if (this.creating()) return;
    this.formOpen.set(false);
    this.focusSoon(this.newButton);
  }

  protected setName(name: string): void {
    this.name.set(name);
    this.createError.set('');
  }

  protected create(): void {
    const name = this.name().trim();
    if (!validKeyName(name) || this.creating()) return;
    this.creating.set(true);
    this.createError.set('');
    this.api.create(name).subscribe({
      next: (k) => {
        this.creating.set(false);
        this.formOpen.set(false);
        this.created.set(k);
        this.keys.update((list) => (list ? [withoutToken(k), ...list.filter((x) => x.id !== k.id)] : list));
        this.announcement.set(`Key ${k.name} created. Copy it now. It will not be shown again.`);
        this.focusSoon(this.copyButton);
      },
      error: (e: unknown) => {
        this.creating.set(false);
        this.createError.set(keyErrorMessage(e, 'Could not create the key.', NAME_RULE));
      },
    });
  }

  protected async copy(): Promise<void> {
    const token = this.created()?.token;
    const field = this.tokenField()?.nativeElement;
    if (!token || !field) return;
    const ok = await copyText(token, field);
    this.copied.set(ok);
    this.copyError.set(ok ? '' : 'Could not copy. Select the key and press Ctrl+C.');
    this.announcement.set(ok ? 'Key copied' : 'Could not copy the key');
    clearTimeout(this.copyTimer);
    if (ok) this.copyTimer = setTimeout(() => this.copied.set(false), FEEDBACK_MS);
  }

  /** Done: the token is forgotten for good. */
  protected dismiss(): void {
    this.forgetToken();
    this.focusSoon(this.newButton);
  }

  protected askRevoke(k: UploadKey): void {
    this.revokeError.set('');
    this.pending.set(k);
  }

  protected cancelRevoke(): void {
    if (!this.revoking()) this.pending.set(null);
  }

  protected confirmRevoke(): void {
    const k = this.pending();
    if (!k || this.revoking()) return;
    this.revoking.set(true);
    this.api.revoke(k.id).subscribe({
      next: (revoked) => {
        this.revoking.set(false);
        this.pending.set(null);
        // the answer is the revoked key; should it come back without a status, it is still revoked
        this.keys.update(
          (list) => list?.map((x) => (x.id === k.id ? { ...x, ...revoked, status: revoked?.status ?? 'revoked' } : x)) ?? list,
        );
        if (this.created()?.id === k.id) this.forgetToken();
        this.announcement.set(`Key ${k.name} revoked`);
        // the row lost its Revoke button: land on New key, or in the open panel when it hides New key
        this.focusSoon(() => this.newButton() ?? this.copyButton() ?? this.nameField());
      },
      error: (e: unknown) => {
        this.revoking.set(false);
        this.revokeError.set(keyErrorMessage(e, 'Could not revoke the key.'));
      },
    });
  }

  private forgetToken(): void {
    clearTimeout(this.copyTimer);
    this.created.set(null);
    this.copied.set(false);
    this.copyError.set('');
  }

  /**
   * Focus an element once it is on screen. Change detection is coalesced into an animation frame,
   * so wait for the next render; then one task more, because the confirm dialog closes in an effect
   * after that render and focus given while it is still modal is lost.
   */
  private focusSoon(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(
      () => {
        clearTimeout(this.focusTimer);
        this.focusTimer = setTimeout(() => target()?.nativeElement.focus());
      },
      { injector: this.injector },
    );
  }
}
