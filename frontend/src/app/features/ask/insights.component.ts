import { RouterLink } from '@angular/router';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideUpload } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { BRAND } from '../../core/edition';
import { FileWork } from '../../core/file-work';
import { dayIn } from '../tickets/state/period';
import { TicketSystemService } from '../../core/ticket-system.service';
import { ApiService } from '../../core/api.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { DrawerComponent } from '../tickets/ui/drawer.component';

export interface ChatStatus {
  articles: number;
  knowledge_bases: Record<string, number>;
  tickets: number;
  imported_at: string | null;
  can_import: boolean;
  /** The person importing says who may read the articles; else the listed knowledge bases decide. */
  import_asks_readers: boolean;
  servicenow_url: string;
  /** The portal's incident form, opened pre-filled; null when not configured. */
  ticket_form: { url: string; field: string } | null;
}

interface Insights {
  days: number;
  questions: number;
  matched: number;
  helpful: number;
  not_helpful: number;
  gaps: { question: string; asked_at: string; reason: 'no article' | 'not helpful' }[];
  top_sources: { ref: string; title: string; count: number }[];
}

const PERIODS = [7, 30, 90];

/**
 * Managers' view of the IT help chatbot: how much it is used and how often it finds an answer, the
 * questions to cover next (nothing matched, or rated not helpful), the articles it leans on, and the
 * knowledge-base import. Questions are shown without names.
 */
@Component({
  selector: 'app-chat-insights',
  standalone: true,
  imports: [DatePipe, DecimalPipe, NgIcon, DrawerComponent, RouterLink],
  providers: [provideIcons({ lucideExternalLink, lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tk-drawer [open]="open()" title="IT help insights" [width]="560" (closed)="closed.emit()">
      <div class="seg" role="group" aria-label="Period">
        @for (d of periods; track d) {
          <button type="button" [class.on]="days() === d" [attr.aria-pressed]="days() === d" (click)="setDays(d)">Last {{ d }} days</button>
        }
      </div>

      @if (data(); as d) {
        <div class="tiles">
          <div class="tile"><span class="n">{{ d.questions | number }}</span><span class="l">Questions</span></div>
          <div class="tile"><span class="n">{{ pct(d.matched, d.questions) }}</span><span class="l">Found a source</span></div>
          <div class="tile"><span class="n">{{ d.helpful | number }}</span><span class="l">Rated helpful</span></div>
          <div class="tile" [class.warn]="d.not_helpful > 0"><span class="n">{{ d.not_helpful | number }}</span><span class="l">Not helpful</span></div>
        </div>

        <section>
          <h3>Questions to cover</h3>
          <p class="hint">The knowledge base had no match for these, or the answer didn't help. Write or fix these articles next.</p>
          @if (d.gaps.length) {
            <ul class="gaps">
              @for (g of d.gaps; track $index) {
                <li>
                  <span class="q">{{ g.question }}</span>
                  <span class="meta"><span class="tag" [class.bad]="g.reason === 'not helpful'">{{ g.reason === 'no article' ? 'No article' : 'Not helpful' }}</span>{{ g.asked_at | date: 'd MMM, HH:mm' }}</span>
                </li>
              }
            </ul>
          } @else {
            <p class="empty">None in this period.</p>
          }
        </section>

        <section>
          <h3>Most cited articles</h3>
          @if (d.top_sources.length) {
            <ol class="top">
              @for (s of d.top_sources; track s.ref) {
                <li>
                  @if (articleUrl(s.ref); as url) {
                    <a [href]="url" target="_blank" rel="noopener noreferrer"><span class="ref">{{ s.ref }}</span> {{ s.title || 'Past ticket' }}<ng-icon name="lucideExternalLink" size="13" aria-hidden="true" /></a>
                  } @else {
                    <span><span class="ref">{{ s.ref }}</span> {{ s.title || 'Past ticket' }}</span>
                  }
                  <span class="count">{{ s.count }}</span>
                </li>
              }
            </ol>
          } @else {
            <p class="empty">No answers with citations yet.</p>
          }
        </section>
      } @else if (error()) {
        <p class="alert" role="alert">{{ error() }}</p>
      } @else {
        <p class="empty">Loading.</p>
      }

      @if (status(); as s) {
        <section class="kb">
          <h3>Knowledge base</h3>
          <p class="hint">
            {{ s.articles | number }} articles@if (s.imported_at) {, updated {{ s.imported_at | date: 'd MMM yyyy' }}}, and {{ s.tickets | number }} resolved tickets with notes.
            To update the articles, export the Knowledge Articles list from {{ ticketSystem.name() }} as XML and import it here.
          </p>
          @if (!s.tickets) {
            <p class="hint">
              No ticket has resolution notes yet.
              @if (ticketSystem.hasButton()) {
                They come with the Send to {{ brand }} bookmark, so drag it from
                <a routerLink="/tickets/settings">Ticket Analyser settings</a> to your bookmarks bar again@if (org.words().bookmark_note; as note) { ({{ note }})}.
              }
            </p>
          }
          @if (s.can_import) {
            @if (s.import_asks_readers) {
              <fieldset>
                <legend>Who can read these articles</legend>
                <label><input type="radio" name="readers" [checked]="!openToAll()" (change)="openToAll.set(false)" />Staff who can see ticket details</label>
                <label><input type="radio" name="readers" [checked]="openToAll()" (change)="openToAll.set(true)" />All staff</label>
                @if (openToAll()) {<p class="hint">Leave internal articles out of the export.</p>}
              </fieldset>
            }
            <input #file type="file" accept=".xml" hidden (change)="importKb($event)" />
            <button class="btn" type="button" (click)="file.click()" [disabled]="importing()">
              <ng-icon name="lucideUpload" size="16" aria-hidden="true" />{{ importing() ? 'Importing' : 'Import knowledge base' }}
            </button>
          }
          @if (notice()) {<p class="notice" role="status">{{ notice() }}</p>}
        </section>
      }
    </tk-drawer>
  `,
  styles: `
    :host { display: contents; }
    /* the shared segmented recipe: a recessed well, the selected period the raised key in it */
    .seg {
      display: inline-flex; gap: 2px; padding: 2px; margin-bottom: var(--s4); background: var(--well); border: 1px solid var(--line); border-radius: var(--r1);
      box-shadow: var(--neu-inset);
    }
    .seg > button {
      min-height: 30px; padding: 0 var(--s3); border: 0; border-radius: 6px; background: transparent; color: var(--ink-3); font: inherit; font-size: 13.5px; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .seg > button.on { background: var(--raise); color: var(--ink); font-weight: 600; box-shadow: var(--neu-key), 0 0 0 1px var(--line-strong); }
    .seg > button:active { transform: scale(0.97); }
    .seg > button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    @media (hover: hover) { .seg > button:not(.on):hover { color: var(--ink); } }
    .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s2); margin-bottom: var(--s5); }
    .tile {
      display: flex; flex-direction: column; gap: 4px; padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r2); background: var(--raise);
      box-shadow: var(--neu-raised);
    }
    .tile .n { font: 600 22px/1.1 var(--font-mono); font-variant-numeric: tabular-nums; color: var(--ink); }
    .tile .l { color: var(--ink-3); font-size: 12.5px; }
    .tile.warn .n { color: var(--warn); }
    section { margin-bottom: var(--s5); }
    h3 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
    .hint { margin: 0 0 var(--s3); color: var(--ink-3); font-size: 13px; line-height: 1.5; }
    .gaps, .top { margin: 0; padding: 0; list-style: none; border: 1px solid var(--line); border-radius: var(--r2); }
    .gaps li, .top li { display: flex; gap: var(--s3); align-items: baseline; justify-content: space-between; padding: 10px var(--s3); border-top: 1px solid var(--line); }
    .gaps li:first-child, .top li:first-child { border-top: 0; }
    .gaps li { flex-direction: column; gap: 4px; }
    .q { color: var(--ink); font-size: 14px; line-height: 1.45; }
    .meta { display: flex; align-items: center; gap: var(--s2); color: var(--ink-3); font-size: 12px; }
    .tag { padding: 1px 8px; border-radius: 999px; background: var(--raise); border: 1px solid var(--line); color: var(--ink-2); font-size: 11.5px; font-weight: 600; }
    .tag.bad { background: var(--danger-tint); border-color: transparent; color: var(--danger); }
    .top a { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-2); font-size: 13.5px; text-decoration: none; min-width: 0; transition: color var(--dur-1) var(--ease-out); }
    .top a ng-icon { flex: none; transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      .top a:hover { color: var(--ink); text-decoration: underline; }
      .top a:hover ng-icon { transform: translate(2px, -2px); }
    }
    .ref { font: 600 12px var(--font-mono); color: var(--duty-hover); }
    .count { font: 600 13px var(--font-mono); color: var(--ink-3); }
    .empty { margin: 0; color: var(--ink-3); font-size: 13.5px; }
    .kb { padding-top: var(--s4); border-top: 1px solid var(--line); }
    fieldset { margin: 0 0 var(--s3); padding: 0; border: 0; }
    legend { padding: 0; color: var(--ink-2); font-size: 13.5px; font-weight: 600; }
    fieldset label { display: flex; align-items: center; gap: var(--s2); min-height: 36px; color: var(--ink-2); font-size: 13.5px; }
    fieldset input, fieldset .hint { margin: 0; }
    .notice { margin: var(--s2) 0 0; color: var(--ink-2); font-size: 13px; }
    @media (max-width: 600px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
})
export class ChatInsightsComponent {
  protected readonly brand = BRAND;
  protected readonly ticketSystem = inject(TicketSystemService);
  protected readonly org = inject(OrgProfileService);
  private readonly api = inject(ApiService);
  private readonly files = inject(FileWork);
  readonly open = input.required<boolean>();
  readonly status = input<ChatStatus | null>(null);
  readonly closed = output<void>();
  /** The knowledge base changed: the page reloads its status. */
  readonly imported = output<void>();

  protected readonly periods = PERIODS;
  protected readonly days = signal(30);
  protected readonly data = signal<Insights | null>(null);
  protected readonly error = signal('');
  protected readonly importing = signal(false);
  protected readonly notice = signal('');
  /** For one file: the next one starts private again. */
  protected readonly openToAll = signal(false);

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.load());
    });
  }

  protected setDays(d: number): void {
    this.days.set(d);
    this.load();
  }

  protected pct(part: number, whole: number): string {
    return whole ? `${Math.round((100 * part) / whole)}%` : 'None yet';
  }

  /** Null without a ticket system to link back to. */
  protected articleUrl(ref: string): string | null {
    const base = this.status()?.servicenow_url;
    if (!base) return null;
    return ref.startsWith('KB') ? `${base}/kb_view.do?sysparm_article=${ref}` : `${base}/incident_list.do?sysparm_query=number=${ref}`;
  }

  private load(): void {
    this.error.set('');
    this.api.get<Insights>('/chatbot/insights', { days: this.days() }).subscribe({
      next: (d) => this.data.set(d),
      error: () => this.error.set("The insights didn't load. Choose a period to try again."),
    });
  }

  protected async importKb(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const open = this.status()?.import_asks_readers ? this.openToAll() : null;
    const today = dayIn(this.org.profile().timezone, new Date());
    this.importing.set(true);
    this.notice.set('');
    try {
      const res = await firstValueFrom(this.files.importKnowledge(file, open, today));
      const left = Object.entries(res.dropped).map(([why, n]) => `${n} ${why}`).join(', ');
      this.notice.set(`Imported ${res.kept} articles.${left ? ` Left out: ${left}.` : ''}`);
      this.openToAll.set(false);
      this.imported.emit();
    } catch (e) {
      const detail = e instanceof HttpErrorResponse ? (e.error as { detail?: string } | null)?.detail : null;
      this.notice.set(detail || "The knowledge base wasn't imported. Check that the file is the XML export and try again.");
    } finally {
      this.importing.set(false);
    }
  }
}
