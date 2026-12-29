import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { OrgProfileService } from '../../../core/org-profile.service';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { TicketsApi } from '../data/tickets-api';
import { BackfillJob, Sources, UploadReceipt } from '../models';
import { dayIn } from '../state/period';
import { ImportFile, ImportMessage, readMessage, sinceDay } from './servicenow-link';

interface Step {
  text: string;
  error?: boolean;
}

const LABEL: Record<string, string> = { incident: 'Incidents', interaction: 'Walk-ups', survey: 'Survey answers' };
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }); // 'Sep 2025', as elsewhere in the app
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * /import/servicenow: opened by the "Send to SVCLand" bookmark from a ServiceNow tab. It tells
 * that tab which day to export from, waits for the files, and uploads them with the signed-in
 * user's own SVCLand session.
 */
@Component({
  selector: 'app-servicenow-import',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card import">
      <h1>Import from ServiceNow</h1>
      @if (!origin()) {
        <p>ServiceNow's address is not set. An admin adds it in Admin, Settings.</p>
      } @else if (!opener) {
        <p>Open this page with the Send to SVCLand button while you are in ServiceNow.
          <a routerLink="/tickets/settings" [queryParams]="{ section: 'sources' }">Set up the button</a>.</p>
      } @else {
        <ul class="steps">
          @for (s of steps(); track $index) {<li [class.err]="s.error">{{ s.text }}</li>}
          @if (status() && !done()) {<li class="now" role="status">{{ status() }}</li>}
        </ul>
        @if (done()) {<a class="btn btn-sm" routerLink="/tickets/brief">Open the Ticket Analyser</a>}
      }
    </section>
  `,
  styles: `
    .import { max-width: 640px; margin: var(--s6) auto; padding: var(--s5); }
    h1 { margin: 0 0 var(--s3); font-size: var(--t-h2, 18px); font-weight: 600; }
    p { margin: 0; color: var(--ink-2); line-height: 1.5; }
    .steps { display: grid; gap: var(--s2); margin: 0 0 var(--s4); padding: 0; list-style: none; color: var(--ink-2); }
    .steps li { padding-top: var(--s2); border-top: 1px solid var(--line-soft); }
    .steps li:first-child { padding-top: 0; border-top: 0; }
    .err { color: var(--danger); }
    .now { color: var(--ink-3); }
  `,
})
export class ServiceNowImportComponent {
  private readonly api = inject(TicketsApi);
  private readonly org = inject(OrgProfileService);
  /** The only site whose messages count, and that gets an answer. */
  protected readonly origin = inject(TicketSystemService).origin;
  protected readonly opener: Window | null = window.opener;
  protected readonly steps = signal<Step[]>([]);
  protected readonly done = signal(false);
  protected readonly status = signal('');
  private jobs: BackfillJob[] = [];
  private left = 0;
  // messages are handled one at a time, in order: an upload finishes before the next file starts
  private queue: Promise<void> = Promise.resolve();
  private streaming = false; // the bookmark sends progress (an older bookmark does not)
  private months = 0;
  private sent = new Set<string>(); // what the uploaded files were: 'survey', 'month'
  private stale = false;

  constructor() {
    if (!this.opener || !this.origin()) return;
    const onMessage = (e: MessageEvent): void => {
      const msg = readMessage(e, this.opener, this.origin());
      if (msg) this.queue = this.queue.then(() => this.handle(msg));
    };
    window.addEventListener('message', onMessage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('message', onMessage));
    void this.ask();
  }

  private say(text: string, error = false): void {
    this.steps.update((s) => [...s, { text, error }]);
  }

  private async ask(): Promise<void> {
    const [sources, plan] = await Promise.all([
      firstValueFrom(this.api.sources()).catch((): Sources | null => {
        this.say('Could not read the last upload, so asking ServiceNow for the last 14 days.');
        return null;
      }),
      firstValueFrom(this.api.backfill()).catch(() => null),
    ]);
    this.jobs = plan?.jobs ?? [];
    this.left = plan?.left ?? 0;
    const { timezone } = this.org.profile();
    const since = sinceDay(sources, dayIn(timezone, new Date()), timezone);
    const surveys = this.jobs.filter((j) => j.dataset === 'survey').length;
    const what = surveys ? `older tickets and ${surveys} ${surveys === 1 ? 'month' : 'months'} of survey answers` : 'older tickets';
    const months = this.jobs.length ? ` and ${this.jobs.length} past ${this.jobs.length === 1 ? 'export' : 'exports'} to fill in ${what}` : '';
    this.say(`Asking ServiceNow for everything updated since ${since}${months}.`);
    this.opener?.postMessage({ type: 'svcland-ready', since, jobs: this.jobs }, this.origin());
  }

  private async handle(msg: ImportMessage): Promise<void> {
    if (this.done()) return;
    switch (msg.type) {
      case 'svcland-error':
        this.say(msg.message || 'ServiceNow could not export.', true);
        this.status.set('');
        return;
      case 'svcland-progress':
        this.streaming = true;
        this.status.set(`${msg.text}...`);
        return;
      case 'svcland-note':
        this.say(`${msg.text} ${msg.text.includes('-month-') ? 'The next click tries it again.' : 'The tickets still upload; survey results need read access to ServiceNow surveys.'}`, true);
        return;
      case 'svcland-done':
        return this.finish();
      case 'svcland-files':
        msg.notes.forEach((n) => this.say(`${n} The tickets still upload; survey results need read access to ServiceNow surveys.`, true));
        for (const f of msg.files) await this.upload(f);
        // an older bookmark sends every file at once and no 'done'
        if (!this.streaming) {
          this.stale ||= !this.sent.has('survey') && !msg.notes.length;
          this.finish();
        }
    }
  }

  private async upload(f: ImportFile): Promise<void> {
    try {
      const r = (await firstValueFrom(this.api.upload(new File([f.blob], f.name, { type: XLSX })))).receipt;
      this.months += r.month ? 1 : 0;
      if (r.dataset === 'survey') this.sent.add('survey');
      if (f.name.includes('-month-')) this.sent.add('month');
      this.say(receiptLine(r));
      // a bookmark saved before close_notes joined its fields still exports without it
      this.stale ||= r.dataset === 'incident' && !r.has_notes;
    } catch {
      this.say(`${f.name} could not be uploaded. Try again, or upload it by hand in Ticket Analyser settings.`, true);
    }
  }

  private finish(): void {
    this.status.set('');
    this.stale ||= this.jobs.length > 0 && !this.streaming && !this.sent.has('month');
    if (this.stale) {
      this.say('This bookmark is out of date: it leaves out resolution notes, survey results or older tickets. Drag the Send to SVCLand button in Ticket Analyser settings to your bookmarks bar again, replacing the old one.', true);
    } else if (this.left > this.months) {
      const n = this.left - this.months;
      this.say(`${n} past ${n === 1 ? 'export is' : 'exports are'} still to come: click Send to SVCLand in ServiceNow again to continue.`);
    } else if (this.left) {
      this.say('Every past month is now in SVCLand, with resolve times and survey results.');
    }
    this.done.set(true);
  }
}

/** "Incidents, Sep 2025: 1,000 rows uploaded, 10 new and 990 updated." */
export function receiptLine(r: UploadReceipt): string {
  const what = LABEL[r.dataset] ?? r.dataset;
  const when = r.month ? `, ${MONTH.format(new Date(`${r.month}-01T00:00:00Z`))}` : '';
  const noun = r.dataset === 'survey' ? 'answers' : 'tickets';
  return `${what}${when}: ${r.rows.toLocaleString('en-GB')} rows uploaded, ${r.new.toLocaleString('en-GB')} new and ${r.updated.toLocaleString('en-GB')} updated ${noun}.`;
}
