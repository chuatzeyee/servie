import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideChevronRight, lucideCircleDashed, lucideScanLine, lucideWarehouse } from '@ng-icons/lucide';
import { catchError, firstValueFrom, of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { CountUpDirective } from '../../core/count-up.directive';
import { Asset, StocktakeSession, Variance, Warehouse } from '../../core/models';
import { ADMIN_STYLES } from '../admin/admin-ui';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { speechCtor } from '../shared/speech';
import { RoomRow, RoomState, knownRooms, percent, quarterChoices, quarterLabel, quarterOf, roomRows } from './stocktake-model';
import { OVERVIEW_STYLES } from './stocktake-overview.styles';

const STATE_LABEL: Record<RoomState, string> = { open: 'In progress', todo: 'Not started', done: 'Counted' };
const STATE_ICON: Record<RoomState, string> = { open: 'lucideScanLine', todo: 'lucideCircleDashed', done: 'lucideCheck' };
/** Past counts shown at first; each needs a request of its own for its result. */
const PAST_STEP = 6;
/** From this many warehouses a search is worth its place. */
const SEARCH_FROM = 8;

/** The page a count is run from: how the quarter stands, a row for each warehouse with its next act, and the counts of the past. */
@Component({
  selector: 'app-stocktake-overview',
  standalone: true,
  imports: [CountUpDirective, DatePipe, FormsModule, NgIcon, RouterLink, SkeletonComponent],
  providers: [provideIcons({ lucideCheck, lucideChevronRight, lucideCircleDashed, lucideScanLine, lucideWarehouse })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stocktake-overview.component.html',
  styles: [PAGE_HEAD_STYLES, ADMIN_STYLES, OVERVIEW_STYLES],
})
export class StocktakeOverviewComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  /** A session was started or picked to go on with. */
  readonly begin = output<StocktakeSession>();
  /** The result of a session is asked for. */
  readonly result = output<StocktakeSession>();

  protected readonly stateLabel = STATE_LABEL;
  protected readonly stateIcon = STATE_ICON;
  protected readonly quarterLabel = quarterLabel;
  protected readonly percent = percent;
  protected readonly searchFrom = SEARCH_FROM;
  protected readonly voice = !!speechCtor();
  protected readonly mayCount = this.auth.can('stocktake', 'edit');
  protected readonly seesInventory = this.auth.can('inventory');

  readonly now = quarterOf(new Date());
  readonly quarter = signal(this.now);
  readonly search = signal('');
  readonly sessions = signal<StocktakeSession[] | null>(null);
  readonly failed = signal(false);
  /** The warehouse whose session is being started. */
  readonly busy = signal<number | null>(null);
  readonly error = signal('');
  readonly pastShown = signal(PAST_STEP);
  private readonly warehouses = signal<Warehouse[] | null>(null);
  private readonly warehousesRead = signal(false);
  private readonly assets = signal<Asset[] | null>(null);
  /** Results by session; null for one that could not be read. */
  readonly results = signal<ReadonlyMap<number, Variance | null>>(new Map());
  private readonly asked = new Set<number>();

  protected readonly ready = computed(() => this.sessions() !== null && this.warehousesRead());
  protected readonly quarters = computed(() => quarterChoices(this.now, this.sessions() ?? []));
  protected readonly rooms = computed(() => knownRooms(this.warehouses(), this.sessions() ?? []));
  readonly rows = computed(() => roomRows(this.rooms(), this.sessions() ?? [], this.quarter()));
  protected readonly shownRows = computed(() => {
    const t = this.search().trim().toLowerCase();
    return t ? this.rows().filter((r) => `${r.warehouse.name} ${r.place}`.toLowerCase().includes(t)) : this.rows();
  });
  /** The one row that carries the bright button: the first with something left to do. */
  protected readonly nextId = computed(() => this.shownRows().find((r) => r.state !== 'done' && this.holds(r) !== 0)?.warehouse.id ?? null);
  readonly tally = computed(() => {
    const of = (state: RoomState): number => this.rows().filter((r) => r.state === state).length;
    return { rooms: this.rows().length, open: of('open'), todo: of('todo'), done: of('done') };
  });
  /** Assets sighted this quarter out of all that the warehouses hold; null while a part of it is not known. */
  readonly sighted = computed(() => {
    let seen = 0;
    let held = 0;
    for (const row of this.rows()) {
      const holds = this.holds(row);
      const found = row.session ? this.results().get(row.session.id)?.total_sighted : 0;
      if (holds === null || found === undefined) return null;
      seen += found;
      held += holds;
    }
    return { seen, held };
  });
  protected readonly past = computed(() => (this.sessions() ?? []).filter((s) => s.closed_at));

  /** How many assets each warehouse holds, from the inventory. */
  private readonly counts = computed(() => {
    const assets = this.assets();
    if (!assets) return null;
    const map = new Map<number, number>();
    for (const a of assets) map.set(a.warehouse.id, (map.get(a.warehouse.id) ?? 0) + 1);
    return map;
  });

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.failed.set(false);
    this.api.get<StocktakeSession[]>('/stocktake/sessions').subscribe({
      next: (s) => {
        this.sessions.set(s);
        this.readResults();
      },
      error: () => this.failed.set(true),
    });
    // somebody may count without seeing the inventory: the rooms then come from the sessions
    if (!this.seesInventory) {
      this.warehousesRead.set(true);
      return;
    }
    this.api.get<Warehouse[]>('/inventory/warehouses').subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehousesRead.set(true);
      },
      error: () => this.failed.set(true),
    });
    this.api.get<Asset[]>('/inventory/assets').pipe(catchError(() => of(null))).subscribe((a) => this.assets.set(a));
  }

  protected pickQuarter(quarter: string): void {
    this.quarter.set(quarter);
    this.error.set('');
    this.readResults();
  }

  protected showMorePast(): void {
    this.pastShown.set(this.past().length);
    this.readResults();
  }

  /** The results that are on the page: the rows' sessions and the past counts shown. */
  private readResults(): void {
    const own = roomRows(knownRooms(null, this.sessions() ?? []), this.sessions() ?? [], this.quarter());
    const needed = [...own.map((r) => r.session), ...this.past().slice(0, this.pastShown())];
    for (const s of needed) {
      if (!s || this.asked.has(s.id)) continue;
      this.asked.add(s.id);
      this.api.get<Variance>(`/stocktake/sessions/${s.id}/variance`).pipe(catchError(() => of(null)))
        .subscribe((v) => this.results.update((m) => new Map(m).set(s.id, v)));
    }
  }

  /** The number of assets in a warehouse, or null when nothing says. */
  holds(row: RoomRow): number | null {
    const counted = row.session ? this.results().get(row.session.id)?.total_expected : undefined;
    return counted ?? (this.counts() ? (this.counts()!.get(row.warehouse.id) ?? 0) : null);
  }

  async start(row: RoomRow): Promise<void> {
    if (this.busy() !== null) return; // guard against double-submit
    this.busy.set(row.warehouse.id);
    this.error.set('');
    try {
      this.begin.emit(await firstValueFrom(
        this.api.post<StocktakeSession>('/stocktake/sessions', { warehouse_id: row.warehouse.id, quarter: this.quarter() }),
      ));
    } catch (e: unknown) {
      const detail = e instanceof HttpErrorResponse && typeof e.error?.detail === 'string' ? e.error.detail : 'The count did not start. Try again.';
      this.error.set(detail);
      if (e instanceof HttpErrorResponse && e.status === 409) this.load(); // somebody else began it: show it as under way
    } finally {
      this.busy.set(null);
    }
  }
}
