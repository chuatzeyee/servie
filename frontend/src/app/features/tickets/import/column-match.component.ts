import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild,
} from '@angular/core';
import { Dataset, DateCounts, DateOrder, ImportMatch, ImportPreview, TicketField } from '../models';
import { DATASET_LABEL, plural } from '../settings/sources-model';
import { fmtInt } from '../ui/chart-math';

const FIELDS: readonly { key: TicketField; label: string; required?: true }[] = [
  { key: 'number', label: 'Ticket number', required: true },
  { key: 'description', label: 'Description', required: true },
  { key: 'opened', label: 'Opened' },
  { key: 'resolved_at', label: 'Resolved' },
  { key: 'closed_at', label: 'Closed' },
  { key: 'state', label: 'Status' },
  { key: 'priority', label: 'Priority' },
  { key: 'incident_type', label: 'Type' },
  { key: 'category', label: 'Category' },
  { key: 'subcategory', label: 'Subcategory' },
  { key: 'caller', label: 'Requester' },
  { key: 'department', label: 'Department' },
  { key: 'location', label: 'Location' },
  { key: 'assignment_group', label: 'Assigned team' },
  { key: 'assigned_to', label: 'Assigned to' },
  { key: 'resolution_notes', label: 'Resolution notes' },
  { key: 'close_code', label: 'Resolution code' },
];
const DATES: readonly TicketField[] = ['opened', 'resolved_at', 'closed_at'];
const NO_DATES: DateCounts = { day_first: 0, month_first: 0, either: 0, clear: 0, unreadable: 0 };
const SAMPLES = 3;

/** What each chosen column of a file is, with values from it: corrected here, then confirmed. The server checks it again. */
@Component({
  selector: 'app-column-match',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h3 #heading tabindex="-1">Check the columns</h3>
      <p class="file"><span class="name">{{ fileName() }}</span><span class="rows">{{ fmt(preview().rows) }} rows</span></p>
      @if (preview().remembered) {<p class="note">Matched the same way as last time</p>}
    </header>

    <div class="fields">
      <div class="field">
        <label for="match-dataset">Import as</label>
        <select id="match-dataset" class="input" [disabled]="busy()" (change)="setDataset($event)">
          @for (d of datasets; track d) {<option [value]="d" [selected]="d === dataset()">{{ datasetLabel[d] }}</option>}
        </select>
      </div>
      @for (f of fields; track f.key) {
        <div class="field">
          <label [attr.for]="'match-' + f.key">{{ f.label }}@if (f.required) {<span class="req">Required</span>}</label>
          <select [id]="'match-' + f.key" class="input" [required]="!!f.required" [disabled]="busy()" (change)="choose(f.key, value($event))">
            <option value="" [selected]="!mapping()[f.key]">{{ f.required ? 'Choose a column' : 'Not in this file' }}</option>
            @for (h of preview().headers; track h) {<option [value]="h" [selected]="h === mapping()[f.key]">{{ h }}</option>}
          </select>
          <p class="sample" [title]="samples()[f.key] ?? ''">{{ samples()[f.key] ?? '' }}</p>
        </div>
      }
      @if (dateColumns().length) {
        <div class="field">
          @if (order() === 'ambiguous') {
            <label for="match-order">Date format<span class="req">Required</span></label>
            <select id="match-order" class="input" required [disabled]="busy()" (change)="setAnswer($event)">
              <option value="" [selected]="!answer()">Choose</option>
              <option value="dmy" [selected]="answer() === 'dmy'">Day first: 03/04/2026 is 3 April</option>
              <option value="mdy" [selected]="answer() === 'mdy'">Month first: 03/04/2026 is 4 March</option>
            </select>
          } @else {
            <span class="label">Date format</span>
            <span class="settled">{{ settled() }}</span>
          }
          <p class="sample warn">{{ dateNote() }}</p>
        </div>
      }
    </div>

    <dl>
      @if (left().length) {<div><dt>Not imported </dt><dd>{{ left().join(', ') }}</dd></div>}
      @if (preview().other_sheets.length) {<div><dt>Sheets not imported </dt><dd>{{ preview().other_sheets.join(', ') }}</dd></div>}
    </dl>

    @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
    <ng-content />
    <div class="actions" [hidden]="sending()">
      <button type="button" class="btn btn-primary go" [disabled]="!ready() || busy()" (click)="confirm()">{{ busy() ? 'Importing...' : 'Import tickets' }}</button>
      <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="cancelled.emit()">Cancel</button>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s4); container: match / inline-size; }
    header { display: flex; flex-direction: column; gap: 4px; }
    h3 { font-size: var(--t-body); font-weight: 600; }
    h3:focus { outline: none; }
    p { margin: 0; }
    .file { display: flex; gap: var(--s3); min-width: 0; color: var(--ink-3); font-size: var(--t-small); }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rows { flex: none; font-family: var(--font-mono); }
    .note { color: var(--ink-2); font-size: var(--t-small); }
    .fields { border: 1px solid var(--line); border-radius: var(--r2); }
    .field {
      display: grid; grid-template-columns: minmax(0, 150px) minmax(0, 260px) minmax(0, 1fr); align-items: center; gap: var(--s1) var(--s4);
      padding: var(--s2) var(--s4); border-top: 1px solid var(--line-soft);
    }
    .field:first-child { border-top: 0; }
    label, .label { color: var(--ink); font-size: var(--t-small); font-weight: 500; }
    .req { display: block; color: var(--ink-3); font-size: 12px; font-weight: 400; }
    .input { width: 100%; min-width: 0; }
    .sample { overflow: hidden; color: var(--ink-3); font-size: var(--t-small); text-overflow: ellipsis; white-space: nowrap; }
    .sample:empty { display: none; }
    .warn { color: var(--ink-2); white-space: normal; }
    .settled { color: var(--ink-2); font-size: var(--t-small); }
    dl { display: grid; gap: var(--s2); margin: 0; font-size: var(--t-small); }
    dl:empty { display: none; }
    dt { color: var(--ink-3); }
    dd { margin: 0; color: var(--ink-2); overflow-wrap: anywhere; }
    .error { color: var(--danger); font-size: var(--t-small); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--s2); }
    .actions[hidden] { display: none; }
    @container match (max-width: 620px) {
      .field { grid-template-columns: minmax(0, 1fr); padding: var(--s3); }
      .req { display: inline; margin-left: var(--s2); }
    }
  `,
})
export class ColumnMatchComponent implements AfterViewInit {
  readonly fileName = input.required<string>();
  readonly preview = input.required<ImportPreview>();
  readonly busy = input(false);
  readonly error = input('');
  /** The rows are on their way: what is put into this element says how far, in the place of the buttons. */
  readonly sending = input(false);
  readonly confirmed = output<ImportMatch>();
  readonly cancelled = output<void>();

  protected readonly fields = FIELDS;
  protected readonly datasets: readonly Dataset[] = ['incident', 'interaction'];
  protected readonly datasetLabel = DATASET_LABEL;
  protected readonly fmt = fmtInt;
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  // null: as proposed
  private readonly ownMapping = signal<ImportMatch['mapping'] | null>(null);
  private readonly ownDataset = signal<Dataset | null>(null);
  private readonly ownAnswer = signal<string | null>(null);
  protected readonly mapping = computed(() => this.ownMapping() ?? this.preview().matches);
  protected readonly dataset = computed(() => this.ownDataset() ?? this.preview().dataset);
  /** The answer about the date format; a remembered one is filled in to be checked. */
  protected readonly answer = computed(() => this.ownAnswer() ?? this.preview().remembered_order ?? '');

  protected readonly samples = computed(() => {
    const { headers, sample } = this.preview();
    const of = (header: string): string => sample.map((row) => row[headers.indexOf(header)]).filter(Boolean).slice(0, SAMPLES).join(', ');
    return Object.fromEntries(Object.entries(this.mapping()).map(([field, header]) => [field, of(header)])) as Partial<Record<TicketField, string>>;
  });
  protected readonly left = computed(() => {
    const used = Object.values(this.mapping());
    return this.preview().headers.filter((h) => !used.includes(h));
  });

  /** Counted over every row by the server. An empty column has no counts. */
  protected readonly dateColumns = computed(() => [...new Set(DATES.map((f) => this.mapping()[f]).filter((h): h is string => !!h))]);
  private readonly counts = computed(() =>
    this.dateColumns().map((h) => this.preview().dates[h] ?? NO_DATES).reduce(
      (a, b) => ({
        day_first: a.day_first + b.day_first, month_first: a.month_first + b.month_first, either: a.either + b.either,
        clear: a.clear + b.clear, unreadable: a.unreadable + b.unreadable,
      }), NO_DATES),
  );
  protected readonly order = computed((): DateOrder | 'ambiguous' => {
    const { day_first: day, month_first: month, either } = this.counts();
    if (day && month) return 'ambiguous';
    if (day || month) return day ? 'dmy' : 'mdy';
    return either ? 'ambiguous' : 'iso';
  });
  protected readonly settled = computed(() => {
    if (this.order() !== 'iso') return this.order() === 'dmy' ? 'Day first' : 'Month first';
    const { clear, unreadable } = this.counts();
    if (clear) return unreadable ? 'Clear' : 'Clear in every row';
    return unreadable ? 'Not recognised' : 'No dates';
  });
  protected readonly dateNote = computed(() => {
    const { day_first: day, month_first: month, unreadable } = this.counts();
    const mixed = day > 0 && month > 0;
    if (mixed && !this.answer()) return `${plural(day, 'date')} ${day === 1 ? 'is' : 'are'} day first and ${fmtInt(month)} ${month === 1 ? 'is' : 'are'} month first`;
    const lost = unreadable + (mixed ? (this.answer() === 'dmy' ? month : day) : 0);
    return lost ? `${plural(lost, 'date')} can't be read and will be left empty` : '';
  });
  protected readonly ready = computed(() =>
    FIELDS.every((f) => !f.required || this.mapping()[f.key]) && (this.order() !== 'ambiguous' || !!this.answer()),
  );

  ngAfterViewInit(): void {
    this.heading().nativeElement.focus();
  }

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected setDataset(event: Event): void {
    this.ownDataset.set(this.value(event) as Dataset);
  }

  protected setAnswer(event: Event): void {
    this.ownAnswer.set(this.value(event));
  }

  protected choose(field: TicketField, header: string): void {
    const { [field]: _, ...rest } = this.mapping();
    this.ownMapping.set(header ? { ...rest, [field]: header } : rest);
  }

  protected confirm(): void {
    this.confirmed.emit({
      mapping: this.mapping(),
      date_order: this.order() === 'ambiguous' ? (this.answer() as DateOrder) : null,
      dataset: this.dataset(),
    });
  }
}
