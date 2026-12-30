import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert, lucideCircleCheck, lucideFileSpreadsheet, lucideLoaderCircle, lucideRotateCw, lucideUpload,
} from '@ng-icons/lucide';
import { Observable, Subject, catchError, concatMap, map, of } from 'rxjs';
import { OrgProfileService } from '../../../core/org-profile.service';
import { RowsDirective } from '../../../core/rows.directive';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { UploadReceipt } from '../models';
import { fmtInt } from '../ui/chart-math';
import { DATASET_LABEL, plural, spanText } from './sources-model';

type UploadStatus = 'queued' | 'uploading' | 'done' | 'failed';

interface UploadItem {
  id: number;
  file: File;
  status: UploadStatus;
  receipt: UploadReceipt | null;
  error: string;
}

type Outcome = Pick<UploadItem, 'status' | 'receipt' | 'error'>;

const MAX_BYTES = 30 * 1024 * 1024;
let nextId = 0;

function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Why a file is refused before upload, or '' when it can go. */
function refusal(file: File): string {
  if (!file.name.toLowerCase().endsWith('.xlsx')) return 'Not an .xlsx file. Export the report as Excel (.xlsx).';
  if (file.size > MAX_BYTES) return 'That file is over 30 MB. Export a shorter period and try again.';
  return '';
}

/** Facts from the receipt worth a second look, in plain words. */
export function receiptNotes(r: UploadReceipt): string[] {
  if (r.dataset === 'survey') return r.unparsed_dates ? [`${plural(r.unparsed_dates, 'date')} could not be read`] : [];
  return [
    r.has_resolution ? 'Resolution dates found' : 'No resolution dates in this export',
    r.has_priority ? 'Priority found' : 'No priority column',
    ...(r.dataset === 'incident' && !r.has_notes ? ["No resolution notes, so IT help can't learn from these tickets"] : []),
    ...(r.unparsed_dates ? [`${plural(r.unparsed_dates, 'date')} could not be read`] : []),
    ...(r.skipped_rows ? [`${plural(r.skipped_rows, 'row')} without a ticket number left out`] : []),
    ...(r.unclassified ? [`${plural(r.unclassified, 'ticket')} matched no rule and got a category label`] : []),
    ...(r.ignored_columns.length ? [`Columns left out: ${r.ignored_columns.join(', ')}`] : []),
  ];
}

/** Drop zone + sequential uploads with a progress row and a receipt per file. */
@Component({
  selector: 'app-upload-zone',
  standalone: true,
  imports: [NgIcon, RowsDirective],
  providers: [
    provideIcons({ lucideCircleAlert, lucideCircleCheck, lucideFileSpreadsheet, lucideLoaderCircle, lucideRotateCw, lucideUpload }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="zone" [class.over]="dragging()" (dragenter)="onDrag($event, true)" (dragover)="onDrag($event, true)"
      (dragleave)="onLeave($event)" (drop)="onDrop($event)">
      <span class="badge" aria-hidden="true"><ng-icon name="lucideUpload" size="22" /></span>
      <div class="copy">
        <p class="lead"><span class="drag">Drag exports here, or choose them</span><span class="tap">Add ticket exports</span></p>
        <p class="hint">{{ org.words().uploads }}. The dataset is detected from the columns; re-uploading a period updates its tickets.</p>
      </div>
      <button type="button" class="btn btn-primary pick" (click)="fileInput.click()"><ng-icon name="lucideUpload" size="16" aria-hidden="true" />Choose files</button>
      <input #fileInput class="visually-hidden" type="file" accept=".xlsx" multiple tabindex="-1" aria-hidden="true"
        (change)="onPicked(fileInput)" />
    </div>

    @if (items().length) {
      <div class="queue-head">
        <h3>Uploads</h3>
        @if (finished()) {<button type="button" class="link" (click)="clearFinished()">Clear finished</button>}
      </div>
      <ol class="queue" appRows>
        @for (it of items(); track it.id) {
          <li class="item enter-fade" [class]="it.status">
            <div class="row">
              <ng-icon class="file" name="lucideFileSpreadsheet" size="18" aria-hidden="true" />
              <span class="name" [title]="it.file.name">{{ it.file.name }}</span>
              <span class="size">{{ size(it.file.size) }}</span>
              <span class="status">
                @switch (it.status) {
                  @case ('queued') {Waiting}
                  @case ('uploading') {<ng-icon class="spin" name="lucideLoaderCircle" size="15" aria-hidden="true" />Uploading and classifying...}
                  @case ('done') {<ng-icon name="lucideCircleCheck" size="15" aria-hidden="true" />Added}
                  @case ('failed') {<ng-icon name="lucideCircleAlert" size="15" aria-hidden="true" />Failed}
                }
              </span>
            </div>
            @if (it.status === 'queued' || it.status === 'uploading') {
              <div class="bar" [class.run]="it.status === 'uploading'" role="progressbar" [attr.aria-label]="'Upload of ' + it.file.name"></div>
            }
            @if (it.receipt; as r) {
              <dl class="receipt">
                <div><dt>Kind</dt><dd>{{ datasetLabel[r.dataset] }}</dd></div>
                <div><dt>Rows</dt><dd class="num">{{ fmt(r.rows) }}</dd></div>
                <div><dt>New</dt><dd class="num">{{ fmt(r.new) }}</dd></div>
                <div><dt>Updated</dt><dd class="num">{{ fmt(r.updated) }}</dd></div>
                <div class="wide"><dt>Opened</dt><dd>{{ span(r.first_opened, r.last_opened) }}</dd></div>
              </dl>
              <ul class="notes">@for (n of notes(r); track n) {<li>{{ n }}</li>}</ul>
            }
            @if (it.status === 'failed') {
              <p class="error">{{ it.error }}
                @if (!refused(it.file)) {
                  <button type="button" class="link" (click)="retry(it)"><ng-icon name="lucideRotateCw" size="13" aria-hidden="true" />Try again</button>
                }
              </p>
            }
          </li>
        }
      </ol>
    }
    <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s3); container: upload / inline-size; }
    .zone {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: 'badge copy pick'; align-items: center; gap: var(--s4);
      padding: var(--s4) var(--s5); border: 1.5px dashed var(--line-strong); border-radius: var(--r3); background: var(--inset);
      box-shadow: var(--neu-inset);
      transition: border-color var(--dur-2) var(--ease-out), background-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .zone.over { border-color: var(--duty); background: var(--duty-tint); box-shadow: var(--neu-pressed), var(--neu-glow); }
    .badge {
      grid-area: badge; display: grid; place-items: center; width: 48px; height: 48px; border-radius: 999px;
      background: var(--duty-tint); color: var(--duty-hover); transition: transform var(--dur-2) var(--ease-key);
    }
    .over .badge { transform: translateY(-3px) scale(1.06); }
    .copy { grid-area: copy; min-width: 0; }
    .lead { margin: 0; font-size: var(--t-body); font-weight: 600; }
    .tap { display: none; }
    .hint { margin: 2px 0 0; max-width: 72ch; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    .pick { grid-area: pick; }
    @media (pointer: coarse) { .drag { display: none; } .tap { display: inline; } }
    @container upload (max-width: 620px) {
      .zone { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: 'badge copy' 'pick pick'; align-items: start; gap: var(--s3); padding: var(--s4); }
      .badge { width: 40px; height: 40px; }
      .pick { width: 100%; }
    }
    .queue-head { display: flex; align-items: baseline; justify-content: space-between; margin-top: var(--s1); }
    h3 { font-size: var(--t-small); font-weight: 600; color: var(--ink-2); letter-spacing: 0; }
    .queue { display: flex; flex-direction: column; gap: var(--s2); margin: 0; padding: 0; list-style: none; }
    .item { padding: var(--s3) var(--s4); border: 1px solid var(--line); border-radius: var(--r2); background: var(--panel); transition: border-color var(--dur-2) var(--ease-out); }
    .item.done { border-color: color-mix(in srgb, var(--ok) 35%, transparent); }
    .item.failed { border-color: color-mix(in srgb, var(--danger) 45%, transparent); }
    .row { display: flex; align-items: center; gap: var(--s2); min-width: 0; font-size: var(--t-small); }
    .file { color: var(--ink-3); flex: none; }
    .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--ink); }
    .size { color: var(--ink-3); font-family: var(--font-mono); flex: none; }
    .status { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; flex: none; color: var(--ink-2); }
    .done .status { color: var(--ok); }
    .done .status ng-icon { animation: tick var(--dur-3) var(--ease-out) 80ms backwards; }
    @keyframes tick { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
    .failed .status { color: var(--danger); }
    .bar { position: relative; height: 4px; margin-top: var(--s2); border-radius: 2px; background: var(--raise); box-shadow: var(--neu-inset); overflow: hidden; }
    .bar.run::after { content: ''; position: absolute; inset: 0; width: 35%; border-radius: 2px; background: var(--duty); animation: slide 1.2s var(--ease-in-out) infinite; }
    .receipt { display: flex; flex-wrap: wrap; gap: var(--s1) var(--s5); margin: var(--s3) 0 0; }
    .receipt div { display: flex; flex-direction: column; }
    dt { color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; }
    dd { margin: 0; color: var(--ink); font-size: var(--t-body); font-weight: 500; }
    .num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    .notes { display: flex; flex-wrap: wrap; gap: var(--s1); margin: var(--s2) 0 0; padding: 0; list-style: none; }
    .notes li { padding: 2px 10px; border-radius: 999px; background: var(--raise); color: var(--ink-2); font-size: 12.5px; }
    .error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); margin: var(--s2) 0 0; color: var(--danger); font-size: var(--t-small); }
    .link {
      display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 2px 6px; border: 0; border-radius: 6px;
      background: none; color: var(--duty-hover); font-size: var(--t-small); font-weight: 600; cursor: pointer;
    }
    @media (hover: hover) { .link:hover { text-decoration: underline; } }
    .link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (pointer: coarse) { .link { min-height: 44px; } }
    .spin { animation: spin 900ms linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
  `,
})
export class UploadZoneComponent {
  protected readonly org = inject(OrgProfileService);
  /** Emits after each file is stored, so the sources can be reloaded. */
  readonly uploaded = output<void>();

  private readonly api = inject(TicketsApi);
  protected readonly items = signal<UploadItem[]>([]);
  protected readonly dragging = signal(false);
  protected readonly announcement = signal('');
  protected readonly finished = computed(() => this.items().some((i) => i.status === 'done' || i.status === 'failed'));
  protected readonly datasetLabel: Readonly<Record<UploadReceipt['dataset'], string>> = { ...DATASET_LABEL, survey: 'Survey answers' };
  protected readonly fmt = fmtInt;
  protected readonly size = sizeText;
  protected readonly span = spanText;
  protected readonly notes = receiptNotes;
  protected readonly refused = refusal;
  private readonly queue$ = new Subject<UploadItem>();

  constructor() {
    this.queue$
      .pipe(
        concatMap((item) => this.send(item).pipe(map((outcome) => ({ item, outcome })))),
        takeUntilDestroyed(),
      )
      .subscribe(({ item, outcome }) => {
        this.patch(item.id, outcome);
        this.announcement.set(`${item.file.name}: ${outcome.status === 'done' ? 'added' : outcome.error}`);
        if (outcome.status === 'done') this.uploaded.emit();
      });
  }

  protected onDrag(e: DragEvent, over: boolean): void {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    this.dragging.set(over);
  }

  protected onLeave(e: DragEvent): void {
    const zone = e.currentTarget as HTMLElement;
    if (!zone.contains(e.relatedTarget as Node | null)) this.dragging.set(false);
  }

  protected onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    this.add(Array.from(e.dataTransfer?.files ?? []));
  }

  protected onPicked(el: HTMLInputElement): void {
    this.add(Array.from(el.files ?? []));
    el.value = ''; // picking the same file again must fire (change)
  }

  protected retry(item: UploadItem): void {
    this.patch(item.id, { status: 'queued', receipt: null, error: '' });
    this.queue$.next(item);
  }

  protected clearFinished(): void {
    this.items.update((list) => list.filter((i) => i.status === 'queued' || i.status === 'uploading'));
  }

  private add(files: File[]): void {
    const fresh = files.map((file): UploadItem => {
      const error = refusal(file);
      return { id: nextId++, file, status: error ? 'failed' : 'queued', receipt: null, error };
    });
    this.items.update((list) => [...fresh, ...list]);
    fresh.filter((i) => i.status === 'queued').forEach((i) => this.queue$.next(i));
    this.announcement.set(`${plural(fresh.length, 'file')} added to the upload queue`);
  }

  private send(item: UploadItem): Observable<Outcome> {
    this.patch(item.id, { status: 'uploading' });
    return this.api.upload(item.file).pipe(
      map((res): Outcome => ({ status: 'done', receipt: res.receipt, error: '' })),
      catchError((e: unknown) =>
        of<Outcome>({ status: 'failed', receipt: null, error: apiErrorMessage(e, 'The upload failed.') }),
      ),
    );
  }

  private patch(id: number, change: Partial<UploadItem>): void {
    this.items.update((list) => list.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }
}
