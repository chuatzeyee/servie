import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, output, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideUpload } from '@ng-icons/lucide';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { ImportMatch, ImportPreview, ImportSystem, UploadResult } from '../models';
import { fmtInt } from '../ui/chart-math';
import { DATASET_LABEL, plural, spanText } from '../settings/sources-model';
import { receiptNotes } from '../settings/upload-zone.component';
import { BRAND } from '../../../core/edition';
import { FileWork } from '../../../core/file-work';
import { isSurvey } from './survey';
import { ColumnMatchComponent } from './column-match.component';
import { SystemPickerComponent } from './system-picker.component';

const MAX_BYTES = 30 * 1024 * 1024;

/** An export from any ticket system: choose the system and the file, check the columns, import. */
@Component({
  selector: 'app-ticket-import',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet, ColumnMatchComponent, SystemPickerComponent],
  providers: [provideIcons({ lucideCircleCheck, lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #sent>
      @if (sending(); as p) {
        <p class="sent" role="status">
          <span class="bar" role="progressbar" aria-label="Rows sent" [attr.aria-valuenow]="p.sent" [attr.aria-valuemax]="p.all"><span [style.transform]="'scaleX(' + p.sent / p.all + ')'"></span></span>{{ whole(p.sent) }} of {{ whole(p.all) }} rows sent. Keep this page open.</p>
      }
    </ng-template>
    @if (result(); as r) {
      <div class="receipt enter">
        <p class="lead" tabindex="-1"><ng-icon name="lucideCircleCheck" size="18" aria-hidden="true" />{{ r.filename }}</p>
        <p>{{ counts(r) }}</p>
        <ul>@for (n of notes(r.receipt); track n) {<li>{{ n }}</li>}</ul>
      </div>
      <button type="button" class="btn again" (click)="restart()">Import another file</button>
    } @else if (preview() && file()) {
      <app-column-match [fileName]="file()!.name" [preview]="preview()!" [busy]="busy()" [error]="error()" [sending]="!!sending()"
        (confirmed)="import($event)" (cancelled)="restart()"><ng-container [ngTemplateOutlet]="sent" /></app-column-match>
    } @else {
      <app-system-picker [systems]="systems()" [waiting]="!systems().length && !error()" [selected]="system()" (picked)="pick($event)" />
      @if (sending()) {
        <ng-container [ngTemplateOutlet]="sent" />
      } @else if (system()) {
        <div class="file">
          <button type="button" class="btn btn-primary choose" [disabled]="busy()" (click)="chooser.click()">
            <ng-icon name="lucideUpload" size="16" aria-hidden="true" />{{ busy() ? 'Reading the file...' : 'Choose a file' }}</button>
          <span>.xlsx or .csv, up to 30 MB</span>
          <input #chooser class="visually-hidden" type="file" accept=".xlsx,.csv" tabindex="-1" aria-hidden="true" (change)="chosen(chooser)" />
        </div>
      }
      @if (system()) {
        <p class="note">{{ brand }} replaces the names of callers and staff with numbers, and doesn't keep the names.</p>
      }
      @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: stretch; gap: var(--s4); min-width: 0; }
    p { margin: 0; }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s4); color: var(--ink-3); font-size: var(--t-small); }
    .sent { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s3); min-height: var(--ctl-h); color: var(--ink-2); font-size: var(--t-small); font-variant-numeric: tabular-nums; }
    .bar { width: min(260px, 100%); height: 6px; border-radius: 3px; background: var(--well); overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--duty-fill); transform-origin: left; transition: transform var(--dur-3) var(--ease-out); }
    .note { color: var(--ink-3); font-size: var(--t-small); }
    .receipt { display: grid; gap: var(--s2); padding: var(--s4); border: 1px solid color-mix(in srgb, var(--ok) 35%, transparent); border-radius: var(--r2); color: var(--ink-2); font-size: var(--t-small); }
    .lead { display: flex; align-items: center; gap: var(--s2); min-width: 0; color: var(--ink); font-size: var(--t-body); font-weight: 600; overflow-wrap: anywhere; scroll-margin-block: 160px; }
    .lead:focus { outline: none; }
    .lead ng-icon { flex: none; color: var(--ok); animation: tick var(--dur-3) var(--ease-out) 80ms backwards; }
    @keyframes tick { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
    ul { display: grid; gap: 4px; margin: 0; padding-left: 1.2em; overflow-wrap: anywhere; }
    .choose { scroll-margin-block: 96px; }
    .again { align-self: flex-start; }
    .error { color: var(--danger); font-size: var(--t-small); }
  `,
})
export class TicketImportComponent {
  /** Emits after a file is stored, so the sources can be reloaded. */
  readonly uploaded = output<void>();

  private readonly api = inject(TicketsApi);
  /** Rows sent so far, where the browser reads the file (Servie). */
  private readonly progress = inject(FileWork).progress;
  private readonly destroyed = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly systems = signal<ImportSystem[]>([]);
  protected readonly system = signal<string | null>(null);
  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<ImportPreview | null>(null);
  protected readonly result = signal<UploadResult | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly sending = computed(() => (this.busy() ? this.progress() : null));
  protected readonly brand = BRAND;
  protected readonly notes = receiptNotes;
  protected readonly whole = fmtInt;

  constructor() {
    this.api.importSystems().pipe(takeUntilDestroyed()).subscribe({
      next: (systems) => this.systems.set(systems),
      error: (e: unknown) => this.error.set(apiErrorMessage(e, 'Could not load the ticket systems. Reload the page to try again.')),
    });
  }

  protected pick(system: string): void {
    if (this.busy()) return; // the file being read is matched for the system chosen before
    this.system.set(system);
    this.error.set('');
    this.next('.choose', (button) => button.scrollIntoView({ block: 'nearest' })); // on a phone it is below the list
  }

  protected chosen(input: HTMLInputElement): void {
    const file = input.files?.[0];
    const system = this.system();
    input.value = ''; // choosing the same file again must fire (change)
    if (!file || !system) return;
    if (!/\.(xlsx|csv)$/i.test(file.name)) return this.error.set('That file is not .xlsx or .csv. Export your tickets as one of those and try again.');
    if (file.size > MAX_BYTES) return this.error.set('That file is over 30 MB. Export a shorter period and try again.');
    this.start();
    this.api.inspect(file, system).pipe(takeUntilDestroyed(this.destroyed)).subscribe({
      next: (preview) => {
        this.file.set(file);
        if (isSurvey(system, preview.headers) && /\.xlsx$/i.test(file.name)) return this.send(file);
        this.busy.set(false);
        this.preview.set(preview);
      },
      error: (e: unknown) => this.fail(e, 'That file could not be read. Try again, or export it again.'),
    });
  }

  protected import(match: ImportMatch): void {
    const file = this.file();
    const system = this.system();
    if (!file || !system) return;
    this.start();
    this.send(file, { system, match });
  }

  private send(file: File, from?: { system: string; match: ImportMatch }): void {
    this.api.upload(file, from).subscribe({
      next: (result) => {
        this.busy.set(false);
        this.result.set(result);
        this.uploaded.emit();
        this.next('.lead', (name) => name.focus());
      },
      error: (e: unknown) => this.fail(e, 'The import did not finish. Try again.'),
    });
  }

  protected restart(): void {
    this.file.set(null);
    this.preview.set(null);
    this.result.set(null);
    this.error.set('');
    this.next('[aria-pressed=true]', (tile) => tile.focus());
  }

  protected counts({ receipt: r }: UploadResult): string {
    if (r.dataset === 'survey') return `Survey answers: ${plural(r.rows, 'answer')}, ${fmtInt(r.new)} new and ${fmtInt(r.updated)} updated`;
    const when = r.first_opened ? `, ${spanText(r.first_opened, r.last_opened)}` : '';
    return `${DATASET_LABEL[r.dataset]}: ${plural(r.rows, 'ticket')}, ${fmtInt(r.new)} new and ${fmtInt(r.updated)} updated${when}`;
  }

  /** Once the next step is on screen. */
  private next(selector: string, act: (el: HTMLElement) => void): void {
    afterNextRender(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>(selector);
      if (el) act(el);
    }, { injector: this.injector });
  }

  private start(): void {
    this.busy.set(true);
    this.error.set('');
  }

  private fail(e: unknown, fallback: string): void {
    this.busy.set(false);
    this.error.set(apiErrorMessage(e, fallback));
  }
}
