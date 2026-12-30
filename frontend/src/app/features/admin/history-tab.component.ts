import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBuilding2, lucideChevronDown, lucideDownload, lucideEye, lucideHistory, lucideSearchX, lucideSettings2, lucideShieldCheck, lucideUserCog, lucideUsers,
} from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AccessModuleDef, AccessProfileSummary, HistoryKind, HistoryRow, Org, User } from '../../core/models';
import { OrgProfileService } from '../../core/org-profile.service';
import { SkeletonComponent } from '../shared/skeleton.component';
import { dayIn } from '../tickets/state/period';
import { AccessService } from './access.service';
import { ADMIN_STYLES } from './admin-ui';
import { KIND_NAMES, byDay, dated, dayLabel, matches, toCsv } from './history/log';
import { HISTORY_STYLES } from './history/history-styles';
import { Entry, GONE, namesOf, toEntry } from './history/sentences';
import { OrgService } from './org.service';

const KINDS: readonly { key: HistoryKind; icon: string }[] = [
  { key: 'user', icon: 'lucideUsers' },
  { key: 'profile', icon: 'lucideShieldCheck' },
  { key: 'override', icon: 'lucideUserCog' },
  { key: 'org', icon: 'lucideBuilding2' },
  { key: 'setting', icon: 'lucideSettings2' },
  { key: 'view_as', icon: 'lucideEye' },
];
const ICONS = new Map(KINDS.map(({ key, icon }) => [key, icon]));
const PAGE_SIZE = 100;

/**
 * History: who changed what about people, access and settings, a sentence for each, by day. Person and kind are asked
 * of the server; the search and the dates work on what has been loaded, and the page says where that ends.
 */
@Component({
  selector: 'app-history-tab',
  standalone: true,
  imports: [NgIcon, SkeletonComponent],
  providers: [provideIcons({ lucideBuilding2, lucideChevronDown, lucideDownload, lucideEye, lucideHistory, lucideSearchX, lucideSettings2, lucideShieldCheck, lucideUserCog, lucideUsers })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel" aria-labelledby="history-h">
      <header class="panel-head">
        <div><h2 id="history-h">History</h2><p class="sub">Times are in the {{ zoneName() }} time zone.</p></div>
        <div class="panel-acts">
          <button type="button" class="btn csv" [disabled]="!shown().length" (click)="download()"><ng-icon name="lucideDownload" size="16" aria-hidden="true" />Download as CSV</button>
        </div>
      </header>

      <div class="bar">
        <input class="input grow search" type="search" placeholder="Search" aria-label="Search the history" [value]="text()" (input)="text.set($any($event.target).value)" />
        <select class="input person" aria-label="Person" (change)="setPerson($any($event.target).value)">
          <option value="" [selected]="person() === null">Everyone</option>
          @for (u of users(); track u.id) {<option [value]="u.id" [selected]="u.id === person()">{{ u.full_name }}</option>}
        </select>
        <span class="dates">
          <label>From <input class="input from" type="date" [value]="from()" [max]="to() || today()" (change)="from.set($any($event.target).value)" /></label>
          <label>To <input class="input to" type="date" [value]="to()" [min]="from()" [max]="today()" (change)="to.set($any($event.target).value)" /></label>
        </span>
      </div>
      <div class="kinds" role="group" aria-label="Kind">
        <button type="button" [class.on]="kind() === null" [attr.aria-pressed]="kind() === null" (click)="setKind(null)">All</button>
        @for (k of kinds; track k.key) {
          <button type="button" [attr.data-kind]="k.key" [class.on]="kind() === k.key" [attr.aria-pressed]="kind() === k.key" (click)="setKind(k.key)">
            <ng-icon [name]="k.icon" size="15" aria-hidden="true" />{{ names[k.key] }}
          </button>
        }
      </div>

      @if (error()) {
        <div class="admin-error" role="alert">{{ error() }} @if (!rows().length) {<button type="button" class="btn btn-sm" (click)="reload()">Try again</button>}</div>
      }

      @if (loading() && !rows().length) {
        <div class="wait"><app-skeleton [count]="6" [height]="52" /></div>
      } @else {
        @for (d of days(); track d.day) {
          <section class="day" [attr.aria-label]="d.label">
            <h3>{{ d.label }}</h3>
            <ul>
              @for (e of d.entries; track e.id) {
                <li [class.open]="opened().has(e.id)">
                  <div class="line">
                    <span class="row-lead" aria-hidden="true">{{ initials(e.who) }}</span>
                    <p class="said"><strong>{{ e.who }}</strong> {{ e.what }}</p>
                    <span class="meta"><span class="kind"><ng-icon [name]="icon(e.kind)" size="15" aria-hidden="true" />{{ names[e.kind] }}</span><time [attr.datetime]="e.at">{{ e.time }}</time></span>
                    @if (e.changes.length || e.note) {
                      <button type="button" class="more" [attr.aria-expanded]="opened().has(e.id)" [attr.aria-controls]="'h-' + e.id" [attr.aria-label]="'What changed: ' + e.who + ' ' + e.what" (click)="toggle(e.id)"><ng-icon name="lucideChevronDown" size="18" aria-hidden="true" /></button>
                    }
                  </div>
                  @if (opened().has(e.id)) {
                    <div class="fields" [id]="'h-' + e.id">
                      @if (e.changes.length) {
                        @let had = hasSide(e, 'before');
                        @let has = hasSide(e, 'after');
                        <table>
                          <thead><tr><th scope="col"><span class="sr-only">Field</span></th>@if (had) {<th scope="col">Before</th>}@if (has) {<th scope="col">After</th>}</tr></thead>
                          <tbody>
                            @for (c of e.changes; track $index) {
                              <tr><th scope="row">{{ c.field }}</th>@if (had) {<td data-l="Before">{{ c.before ?? 'None' }}</td>}@if (has) {<td data-l="After" class="now" [class.none]="c.after === null">{{ c.after ?? 'None' }}</td>}</tr>
                            }
                          </tbody>
                        </table>
                      }
                      @if (e.note) {<p>{{ e.note }}</p>}
                    </div>
                  }
                </li>
              }
            </ul>
          </section>
        } @empty {
          @if (!rows().length && !narrowed()) {
            @if (!error()) {
              <div class="empty">
                <ng-icon name="lucideHistory" size="28" aria-hidden="true" /><strong>Nothing has been changed yet</strong>
                <p>From now on, you'll see here who joined or left, whose profile or exceptions changed, every change to teams, lists and settings, and who viewed the app as someone else.</p>
              </div>
            }
          } @else {
            <div class="empty">
              <ng-icon name="lucideSearchX" size="28" aria-hidden="true" /><strong>Nothing matches</strong>
              <p>{{ hasMore() ? 'No entry loaded so far matches, but an older one might.' : 'Search for something else, or show everything again.' }}</p>
              <button type="button" class="btn clear" (click)="clear()">Show everything</button>
            </div>
          }
        }

        @if (rows().length) {
          <footer>
            <p role="status">{{ extent() }}</p>
            @if (hasMore()) {<button type="button" class="btn older" [disabled]="loading()" (click)="loadMore()">{{ loading() ? 'Loading' : 'Load older entries' }}</button>}
          </footer>
        }
      }
    </section>
  `,
  styles: [ADMIN_STYLES, HISTORY_STYLES],
})
export class HistoryTabComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly access = inject(AccessService);
  private readonly org = inject(OrgService);
  private readonly profile = inject(OrgProfileService).profile;

  protected readonly kinds = KINDS;
  protected readonly names = KIND_NAMES;

  protected readonly users = signal<User[]>([]);
  private readonly profiles = signal<AccessProfileSummary[]>([]);
  private readonly modules = signal<AccessModuleDef[]>([]);
  private readonly structure = signal<Org | null>(null);
  protected readonly rows = signal<HistoryRow[]>([]);
  protected readonly loading = signal(false);
  protected readonly hasMore = signal(false);
  protected readonly error = signal('');

  protected readonly person = signal<number | null>(null);
  protected readonly kind = signal<HistoryKind | null>(null);
  protected readonly text = signal('');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly opened = signal<ReadonlySet<number>>(new Set());

  protected readonly zoneName = computed(() => this.profile().timezone.replaceAll('_', ' '));
  protected readonly today = computed(() => dayIn(this.profile().timezone, new Date()));
  private readonly entries = computed(() => {
    const names = namesOf({ users: this.users(), profiles: this.profiles(), org: this.structure(), modules: this.modules(), rows: this.rows() });
    return this.rows().map((row) => dated(toEntry(row, names), this.profile().timezone));
  });
  protected readonly shown = computed(() => {
    const filter = { text: this.text(), from: this.from(), to: this.to() };
    return this.entries().filter((entry) => matches(entry, filter));
  });
  protected readonly days = computed(() => byDay(this.shown(), this.today()));
  /** Of the filters, those that work on what is loaded. */
  private readonly sifted = computed(() => !!(this.text().trim() || this.from() || this.to()));
  protected readonly narrowed = computed(() => this.sifted() || this.person() !== null || this.kind() !== null);
  /** How much of the history this is. */
  protected readonly extent = computed(() => {
    const [shown, loaded] = [this.shown().length, this.rows().length];
    const count = this.sifted() ? `${shown} of ${loaded} entries` : loaded === 1 ? '1 entry' : `${loaded} entries`;
    const oldest = this.entries().at(-1);
    if (!this.hasMore() || !oldest) return `${count}. That's everything.`;
    const day = dayLabel(oldest.day, this.today());
    return `${count}, back to ${/day$/.test(day) ? day.toLowerCase() : day}. ${this.sifted() ? "Older ones aren't loaded yet, so they aren't searched." : "Older ones aren't loaded yet."}`;
  });
  /** Bumped on every request; an answer to an earlier one, asked with other filters, is thrown away. */
  private requestSeq = 0;

  ngOnInit(): void {
    void this.loadNames();
    void this.reload();
  }

  /** Each by itself: without one, its entries call people or profiles deleted, and the rest still reads well. */
  private async loadNames(): Promise<void> {
    const [users, profiles, modules, org] = await Promise.allSettled([
      firstValueFrom(this.api.get<User[]>('/users')), this.access.listProfiles(), this.access.listModules(), this.org.load(),
    ]);
    if (users.status === 'fulfilled') this.users.set(users.value);
    if (profiles.status === 'fulfilled') this.profiles.set(profiles.value);
    if (modules.status === 'fulfilled') this.modules.set(modules.value);
    if (org.status === 'fulfilled') this.structure.set(org.value);
    if ([users, profiles, modules, org].some((r) => r.status === 'rejected')) {
      this.error.set("Some names didn't load, so entries may call people or profiles deleted when they aren't. Reload the page to try again.");
    }
  }

  protected setPerson(raw: string): void {
    this.person.set(raw === '' ? null : Number(raw));
    void this.reload();
  }

  protected setKind(kind: HistoryKind | null): void {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    void this.reload();
  }

  protected clear(): void {
    this.text.set('');
    this.from.set('');
    this.to.set('');
    if (this.person() === null && this.kind() === null) return;
    this.person.set(null);
    this.kind.set(null);
    void this.reload();
  }

  protected toggle(id: number): void {
    this.opened.update((open) => new Set(open.has(id) ? [...open].filter((other) => other !== id) : [...open, id]));
  }

  /** Something made has no before, something deleted no after: that column is left out. */
  protected hasSide(entry: Entry, side: 'before' | 'after'): boolean {
    return entry.changes.some((change) => change[side] !== null);
  }

  protected icon(kind: HistoryKind): string {
    return ICONS.get(kind) ?? 'lucideHistory';
  }

  protected initials(name: string): string {
    if (name === GONE) return '?';
    return name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([toCsv(this.shown())], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `history-${this.today()}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  protected reload(): Promise<void> {
    this.rows.set([]);
    this.hasMore.set(false);
    return this.ask(undefined, 'Could not load the history.');
  }

  protected async loadMore(): Promise<void> {
    const last = this.rows().at(-1);
    if (last) await this.ask(last.id, 'Could not load older entries.');
  }

  private async ask(before: number | undefined, failed: string): Promise<void> {
    const seq = ++this.requestSeq;
    this.error.set('');
    this.loading.set(true);
    try {
      const page = await this.access.history({
        user_id: this.person() ?? undefined, kind: this.kind() ?? undefined, limit: PAGE_SIZE, before_id: before,
      });
      if (seq !== this.requestSeq) return;
      this.rows.update((rows) => [...rows, ...page]);
      this.hasMore.set(page.length === PAGE_SIZE);
    } catch {
      if (seq === this.requestSeq) this.error.set(failed);
    } finally {
      if (seq === this.requestSeq) this.loading.set(false);
    }
  }
}
