import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideRotateCw, lucideTrash2 } from '@ng-icons/lucide';
import { AuthService } from '../../../core/auth.service';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { SourceBatch } from '../models';
import { TicketImportComponent } from '../import/ticket-import.component';
import { formatDay, toIso } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt } from '../ui/chart-math';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { ConfirmDialogComponent, askedAbout } from './confirm-dialog.component';
import { CoverageTimelineComponent } from './coverage-timeline.component';
import { GapListComponent } from './gap-list.component';
import { refreshTicketData } from './refresh-data';
import { DATASET_LABEL, deleteImpact, spanText } from './sources-model';
import { UploadKeysComponent } from './upload-keys.component';
import { ServiceNowButtonComponent } from './servicenow-button.component';
import { UploadZoneComponent } from './upload-zone.component';

const pad = (n: number): string => String(n).padStart(2, '0');
/** Files listed until "Show all": automatic uploads add up, and the API sends every file, newest first. */
const RECENT_FILES = 20;

/** Settings > Data sources: upload, the Send from ServiceNow bookmark, automatic uploads (admins), coverage timeline and gaps, uploaded files. */
@Component({
  selector: 'app-settings-sources',
  standalone: true,
  imports: [
    NgIcon, EmptyStateComponent, ConfirmDialogComponent, CoverageTimelineComponent, GapListComponent, ServiceNowButtonComponent,
    TicketImportComponent, UploadKeysComponent, UploadZoneComponent,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideRotateCw, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card enter" style="--i: 0" aria-labelledby="src-upload">
      <header><h2 id="src-upload">Import tickets</h2></header>
      @if (system.directUpload()) {<app-upload-zone (uploaded)="refresh()" />} @else {<app-ticket-import (uploaded)="refresh()" />}
      @if (system.hasButton()) {<app-servicenow-button />}
    </section>

    @if (isAdmin()) {<app-upload-keys style="--i: 1" />}

    @if (store.sources(); as s) {
      <section class="card enter" style="--i: 1" aria-labelledby="src-coverage">
        <header>
          <h2 id="src-coverage">Coverage</h2>
          <p class="sub">The months you have tickets for. Point to a bar, or tab to it, to see its dates.</p>
        </header>
        <app-coverage-timeline [datasets]="s.datasets" [today]="store.today()" />
        <app-gap-list [datasets]="s.datasets" [isManager]="store.isManager()" (changed)="refresh()" />
      </section>

      <section class="card files enter" style="--i: 2" aria-labelledby="src-files">
        <header>
          <h2 id="src-files">Uploaded files <span class="count">{{ fmt(s.batches.length) }}</span></h2>
          <p class="sub">When a later file has the same ticket, it replaces the earlier one. Live rows are the tickets still in use from each file.</p>
        </header>
        @if (s.batches.length) {
          <table id="src-files-list">
            <colgroup>
              <col /><col class="c-period" /><col class="c-rows" /><col class="c-when" />
              @if (store.isManager()) {<col class="c-act" />}
            </colgroup>
            <thead>
              <tr>
                <th scope="col">File</th><th scope="col">Covered period</th>
                <th scope="col" class="r" title="Live rows of rows uploaded">Live rows</th>
                <th scope="col">Uploaded</th>
                @if (store.isManager()) {<th scope="col"><span class="visually-hidden">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              @for (b of shownFiles(); track b.id) {
                <tr>
                  <td class="file">
                    <span class="name" [title]="b.filename">{{ b.filename }}</span>
                    <span class="ds" [class]="b.dataset">{{ datasetLabel[b.dataset] }}</span>
                  </td>
                  <td class="period">{{ span(b.first_opened, b.last_opened) }}</td>
                  <td class="num"><span class="tag">Live </span><b>{{ fmt(b.live_rows) }}</b><span class="of"> of {{ fmt(b.row_count) }}</span></td>
                  <td class="when" [title]="stampTitle(b.created_at)">
                    <span class="day">{{ day(b.created_at) }}</span><span class="by">{{ b.uploaded_by?.full_name ?? 'Unknown' }}</span>
                  </td>
                  @if (store.isManager()) {
                    <td class="act">
                      <button type="button" class="icon" [attr.aria-label]="'Delete ' + b.filename" title="Delete this upload"
                        (click)="askDelete(b)"><ng-icon name="lucideTrash2" size="16" /></button>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
          @if (s.batches.length > recentFiles) {
            <button type="button" class="btn more" aria-controls="src-files-list" [attr.aria-expanded]="allFiles()"
              (click)="allFiles.set(!allFiles())">
              @if (allFiles()) {<span>Show the latest <span class="n">{{ recentFiles }}</span></span>}
              @else {<span>Show all <span class="n">{{ fmt(s.batches.length) }}</span> files</span>}
            </button>
          }
        } @else {
          <tk-empty-state title="No files uploaded yet" text="Import a file from your ticket system above to start." />
        }
      </section>
    } @else if (store.sourcesError()) {
      <div class="error card enter" role="alert">
        <ng-icon name="lucideCircleAlert" size="20" aria-hidden="true" />
        <p>{{ store.sourcesError() }}</p>
        <button type="button" class="btn" (click)="store.reloadSources()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
      </div>
    } @else {
      <p class="visually-hidden" role="status">Loading data sources...</p>
      <span class="skeleton sk" aria-hidden="true"></span>
      <span class="skeleton sk short" aria-hidden="true"></span>
    }

    @if (store.isManager()) {
      <app-settings-confirm [open]="!!pending()" title="Delete this upload?" confirmLabel="Delete upload" busyLabel="Deleting..."
        tone="danger" [busy]="deleting()" [error]="deleteError()" (confirmed)="confirmDelete()" (cancelled)="pending.set(null)">
        @if (asked(); as b) {
          <p class="dlg-file">{{ b.filename }}</p>
          <p>{{ impact() }}</p>
        }
      </app-settings-confirm>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ta-gap, var(--s4)); }
    .card { display: flex; flex-direction: column; gap: var(--s4); padding: var(--ta-pad); min-width: 0; }
    .card:hover { border-color: var(--line); }
    header { display: flex; flex-direction: column; gap: 4px; }
    h2 { display: flex; align-items: baseline; gap: var(--s2); font-size: var(--t-h2); font-weight: 600; }
    .count { color: var(--ink-3); font-family: var(--font-mono); font-size: var(--t-small); font-weight: 500; }
    .sub { margin: 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.5; }
    .files { container: files / inline-size; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--t-small); }
    .c-period { width: 23%; }
    .c-rows { width: 112px; }
    .c-when { width: 132px; }
    .c-act { width: 52px; }
    th {
      padding: 0 var(--s2) 8px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap;
      color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em;
    }
    th:first-child, td:first-child { padding-left: 0; }
    td { padding: 12px var(--s2); border-bottom: 1px solid var(--line-soft); color: var(--ink-2); vertical-align: middle; line-height: 1.4; }
    tbody tr { transition: background var(--dur-1, 140ms) var(--ease-out, ease-out); }
    @media (hover: hover) { tbody tr:hover { background: color-mix(in srgb, var(--raise) 60%, transparent); } }
    tbody tr:last-child td { border-bottom: 0; }
    th.r { text-align: right; }
    .name, .by { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name { color: var(--ink); font-weight: 500; }
    .ds { display: inline-flex; align-items: center; gap: 6px; margin-top: 2px; color: var(--ink-3); font-size: 12.5px; }
    .ds::before { content: ''; width: 8px; height: 8px; border-radius: 2px; background: var(--c-incident); }
    .ds.interaction::before { background: var(--c-walkup); }
    .num { text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .num b { display: block; color: var(--ink); font-weight: 600; }
    .of { display: block; color: var(--ink-3); font-size: 12px; }
    .tag { display: none; }
    .day { display: block; color: var(--ink); white-space: nowrap; }
    .by { color: var(--ink-3); font-size: 12.5px; }
    .act { text-align: right; padding-right: 0; }
    .more { align-self: center; }
    .n { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .icon {
      display: inline-grid; place-items: center; width: 36px; height: 36px; border: 1px solid transparent; border-radius: 999px;
      background: transparent; color: var(--ink-3); cursor: pointer;
      transition: color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .icon ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      .icon:hover {
        color: var(--danger); border-color: color-mix(in srgb, var(--danger) 40%, transparent); background: var(--danger-tint);
        box-shadow: var(--neu-key); transform: translateY(-1px);
      }
      .icon:hover ng-icon { transform: scale(1.1); }
    }
    .icon:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .icon:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    /* narrow cards (phones, tablets in portrait): each file becomes a compact card */
    @container files (max-width: 640px) {
      table, tbody { display: block; }
      colgroup, thead { display: none; }
      tr {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px var(--s3);
        grid-template-areas: 'file act' 'period period' 'rows rows' 'when when'; padding: var(--s3) 0; border-bottom: 1px solid var(--line-soft);
      }
      tbody tr:last-child { border-bottom: 0; }
      td { display: block; padding: 0; border: 0; }
      .file { grid-area: file; }
      .name { font-size: var(--t-body); }
      .period { grid-area: period; color: var(--ink-2); }
      .num { grid-area: rows; display: flex; gap: 0; text-align: left; font-family: var(--font-ui); color: var(--ink-3); }
      .num b, .of { display: inline; font-size: var(--t-small); }
      .num b { font-family: var(--font-mono); margin-left: 4px; }
      .of { white-space: pre; }
      .tag { display: inline; }
      .when { grid-area: when; display: flex; gap: 6px; min-width: 0; }
      .day { color: var(--ink-3); }
      .day::after { content: ','; }
      .act { grid-area: act; align-self: start; }
    }
    .error { flex-direction: row; align-items: center; color: var(--danger); }
    .error p { flex: 1; margin: 0; color: var(--ink-2); }
    .sk { height: 300px; border-radius: var(--r3); }
    .sk.short { height: 220px; }
    .dlg-file { margin: 0 0 var(--s1); color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
    p { margin: 0; }
    @media (pointer: coarse) { .icon { width: 44px; height: 44px; } }
  `,
})
export class SourcesComponent {
  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  private readonly auth = inject(AuthService);
  /** Upload keys are for admins only; nobody else sees the card. */
  protected readonly isAdmin = computed(() => this.auth.can('admin', 'manage'));

  protected readonly pending = signal<SourceBatch | null>(null);
  protected readonly asked = askedAbout(this.pending);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');
  protected readonly impact = computed(() => {
    const b = this.asked();
    return b ? deleteImpact(b) : '';
  });
  protected readonly system = inject(TicketSystemService);
  protected readonly datasetLabel = DATASET_LABEL;
  protected readonly fmt = fmtInt;
  protected readonly span = spanText;
  /** Every uploaded file, or only the newest few (the default). */
  protected readonly allFiles = signal(false);
  protected readonly recentFiles = RECENT_FILES;
  protected readonly shownFiles = computed(() => {
    const batches = this.store.sources()?.batches ?? [];
    return this.allFiles() ? batches : batches.slice(0, RECENT_FILES);
  });

  /** Upload day in the Ticket Analyser's date style ('5 Oct 2026'). */
  protected day(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : formatDay(toIso(d));
  }

  /** Full upload time for the tooltip ('Uploaded 5 Oct 2026 at 11:15'). */
  protected stampTitle(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `Uploaded ${formatDay(toIso(d))} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /** Tickets or coverage changed: reload the sources and drop the shell's cached answers. */
  protected refresh(): void {
    refreshTicketData(this.store);
  }

  protected askDelete(b: SourceBatch): void {
    this.deleteError.set('');
    this.pending.set(b);
  }

  protected confirmDelete(): void {
    const b = this.pending();
    if (!b || this.deleting()) return;
    this.deleting.set(true);
    this.api.deleteBatch(b.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.pending.set(null);
        this.refresh();
      },
      error: (e: unknown) => {
        this.deleting.set(false);
        this.deleteError.set(apiErrorMessage(e, 'Could not delete the upload.'));
      },
    });
  }
}
