import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight, lucidePlus } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { PAGE_HEAD_STYLES, SEG_STYLES } from '../shared/page-styles';
import { LEAVE_STYLES } from './leave.styles';
import { LeaveSheetComponent } from './leave-sheet.component';
import { CalendarDay, LeaveBoard, LeaveEntry, LeaveType, TYPE_LABEL, buildCalendar, isoMonth } from './leave-model';

@Component({
  selector: 'app-leave',
  standalone: true,
  imports: [DatePipe, DecimalPipe, NgIcon, LeaveSheetComponent],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucidePlus })],
  template: `
    <div class="page-head">
      <h1>Leave</h1>
      <div class="page-actions">
        <button class="btn btn-primary" (click)="openSheet()"><ng-icon name="lucidePlus" size="18" aria-hidden="true" />Report leave</button>
      </div>
    </div>

    @if (error()) {
      <p class="alert">{{ error() }}</p>
    }

    <!-- who's out strip -->
    <div class="out-strip">
      <div class="out-cell">
        <span class="out-label">Out today</span>
        @if (!board()) {
          <span class="skeleton bone"></span>
        } @else if (board()!.out_today.length) {
          <div class="chips">
            @for (e of board()!.out_today; track e.id) {
              <button class="chip" [attr.data-t]="e.leave_type" (click)="showEntry(e, true)">
                {{ firstName(e.user.full_name) }}
                @if (e.day_part !== 'full') {
                  <em>{{ e.day_part.toUpperCase() }}</em>
                }
              </button>
            }
          </div>
        } @else {
          <span class="all-in">Everyone's in</span>
        }
      </div>
      <div class="out-cell">
        <span class="out-label">This week</span>
        @if (!board()) {
          <span class="skeleton bone"></span>
        } @else if (board()!.out_this_week.length) {
          <div class="chips">
            @for (e of board()!.out_this_week; track e.id) {
              <button class="chip" [attr.data-t]="e.leave_type" (click)="showEntry(e, false)">
                {{ firstName(e.user.full_name) }}
                <em>{{ e.start_date | date: 'd/M' }}{{ e.start_date !== e.end_date ? '-' + (e.end_date | date: 'd/M') : '' }}</em>
              </button>
            }
          </div>
        } @else {
          <span class="all-in">No one is away</span>
        }
      </div>
    </div>

    <div class="seg tabs" role="tablist" aria-label="Leave views">
      <button role="tab" [class.on]="tab() === 'calendar'" [attr.aria-selected]="tab() === 'calendar'" (click)="tab.set('calendar')">Team calendar</button>
      <button role="tab" [class.on]="tab() === 'mine'" [attr.aria-selected]="tab() === 'mine'" (click)="tab.set('mine')">My leave</button>
    </div>

    @if (tab() === 'calendar') {
      <div class="cal-head">
        <button class="icon-btn" (click)="shiftMonth(-1)" aria-label="Previous month"><ng-icon name="lucideChevronLeft" size="18" aria-hidden="true" /></button>
        <h2>{{ monthLabel() }}</h2>
        <button class="icon-btn" (click)="shiftMonth(1)" aria-label="Next month"><ng-icon name="lucideChevronRight" size="18" aria-hidden="true" /></button>
      </div>

      <div class="legend">
        <span><i class="dot dot-annual"></i>Annual</span>
        <span><i class="dot dot-medical"></i>Medical</span>
        <span><i class="dot dot-planned"></i>Planned</span>
      </div>

      <div class="card cal-card enter-fade">
        <div class="cal-grid cal-dow">
          @for (d of dows; track d) {
            <span class="dow">{{ d }}</span>
          }
        </div>
        <div class="cal-grid">
          @for (day of calDays(); track day.iso) {
            <button
              class="cal-day"
              [class.dim]="!day.inMonth"
              [class.today]="day.isToday"
              [class.weekend]="day.isWeekend"
              [class.selected]="selectedDay() === day.iso"
              (click)="pickDay(day.iso)"
              [attr.aria-label]="day.iso + ', ' + day.entries.length + ' away'"
            >
              <span class="day-num">{{ day.num }}</span>
              <span class="day-marks">
                @for (e of day.entries.slice(0, 3); track e.id) {
                  <i class="dot" [attr.data-t]="e.leave_type"></i>
                }
                @if (day.entries.length > 3) {
                  <span class="more">+{{ day.entries.length - 3 }}</span>
                }
              </span>
            </button>
          }
        </div>
      </div>

      @if (selectedDayEntries(); as sel) {
        @if (selectedDay()) {
          <div class="card day-detail enter" id="day-detail">
            <h3>{{ selectedDay() | date: 'EEEE, d MMM' }}</h3>
            @if (sel.length) {
              @for (e of sel; track e.id) {
                <div class="detail-row">
                  <span class="chip" [attr.data-t]="e.leave_type">{{ typeLabel(e.leave_type) }}</span>
                  <span class="detail-name">{{ e.user.full_name }}</span>
                  <span class="detail-range mono">
                    {{ e.start_date | date: 'd MMM' }}{{ e.start_date !== e.end_date ? ' to ' + (e.end_date | date: 'd MMM') : '' }}
                    @if (e.day_part !== 'full') {
                      ({{ e.day_part.toUpperCase() }})
                    }
                  </span>
                  @if (e.note) {
                    <span class="detail-note">{{ e.note }}</span>
                  }
                </div>
              }
            } @else {
              <p class="all-in">No one is away on this day.</p>
            }
          </div>
        }
      }
    }

    @if (tab() === 'mine') {
      <div class="totals">
        @for (t of types; track t; let i = $index) {
          <div class="total-tile enter" [style.--i]="i">
            <span class="total-n mono">{{ totals()?.[t] ?? 0 | number: '1.0-1' }}</span>
            <span class="total-l"><i class="dot" [attr.data-t]="t"></i>{{ typeLabel(t) }} days, {{ year() }}</span>
          </div>
        }
      </div>

      @if (myEntries().length) {
        @for (e of myEntries(); track e.id) {
          <div class="card my-row enter" [style.--i]="$index < 10 ? $index : 10">
            <span class="chip" [attr.data-t]="e.leave_type">{{ typeLabel(e.leave_type) }}</span>
            <div class="my-main">
              <span class="my-range">
                {{ e.start_date | date: 'EEE d MMM y' }}{{ e.start_date !== e.end_date ? ' to ' + (e.end_date | date: 'EEE d MMM y') : '' }}
                @if (e.day_part !== 'full') {
                  <em>({{ e.day_part.toUpperCase() }} half-day)</em>
                }
              </span>
              <span class="my-days mono">{{ e.days | number: '1.0-1' }}d</span>
              @if (e.note) {
                <span class="my-note">{{ e.note }}</span>
              }
            </div>
            <div class="my-actions">
              <button class="btn btn-sm" (click)="edit(e)">Edit</button>
              <button class="btn btn-sm btn-danger" (click)="remove(e)">Remove</button>
            </div>
          </div>
        }
      } @else {
        <p class="empty">No leave yet. Choose Report leave to add yours.</p>
      }
    }

    @if (sheetOpen()) {
      <app-leave-sheet [entry]="editing()" (closed)="closeSheet()" (saved)="onSaved()" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, SEG_STYLES, LEAVE_STYLES],
})
export class LeaveComponent implements OnInit {
  private api = inject(ApiService);
  auth = inject(AuthService);

  dows = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  types: LeaveType[] = ['annual', 'medical', 'planned'];

  board = signal<LeaveBoard | null>(null);
  month = signal(isoMonth(new Date()));
  tab = signal<'calendar' | 'mine'>('calendar');
  selectedDay = signal<string | null>(null);
  error = signal('');

  myEntries = signal<LeaveEntry[]>([]);
  totals = signal<{ annual: number; medical: number; planned: number } | null>(null);
  year = signal(new Date().getFullYear());

  sheetOpen = signal(false);
  editing = signal<LeaveEntry | null>(null);

  monthLabel = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  });

  calDays = computed<CalendarDay[]>(() => buildCalendar(this.board(), this.month()));

  selectedDayEntries = computed<LeaveEntry[]>(() => {
    const day = this.selectedDay();
    if (!day) return [];
    return (this.board()?.entries ?? []).filter((e) => e.start_date <= day && day <= e.end_date);
  });

  async ngOnInit() {
    await Promise.all([this.loadBoard(), this.loadMine()]);
  }

  async loadBoard() {
    try {
      this.board.set(
        await firstValueFrom(this.api.get<LeaveBoard>('/leave/board', { month: this.month() })),
      );
    } catch {
      this.error.set("The team calendar didn't load. Refresh the page to try again.");
    }
  }

  async loadMine() {
    const me = this.auth.user();
    if (!me) return;
    try {
      const [entries, summary] = await Promise.all([
        firstValueFrom(this.api.get<LeaveEntry[]>('/leave', { user_id: me.id })),
        firstValueFrom(
          this.api.get<{ year: number; totals: { annual: number; medical: number; planned: number } }>(
            '/leave/summary',
          ),
        ),
      ]);
      this.myEntries.set(
        [...entries].sort((a, b) => (a.start_date < b.start_date ? 1 : -1)),
      );
      this.totals.set(summary.totals);
      this.year.set(summary.year);
    } catch {
      this.error.set("Your leave didn't load. Refresh the page to try again.");
    }
  }

  shiftMonth(delta: number) {
    const [y, m] = this.month().split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    this.month.set(isoMonth(d));
    this.selectedDay.set(null);
    void this.loadBoard();
  }

  pickDay(iso: string) {
    const next = this.selectedDay() === iso ? null : iso;
    this.selectedDay.set(next);
    if (next) {
      setTimeout(() =>
        document.getElementById('day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
      );
    }
  }

  showEntry(e: LeaveEntry, today: boolean) {
    const target = today ? (this.board()?.today ?? e.start_date) : e.start_date;
    const day = e.start_date <= target && target <= e.end_date ? target : e.start_date;
    if (!day.startsWith(this.month())) {
      this.month.set(day.slice(0, 7));
      void this.loadBoard();
    }
    this.tab.set('calendar');
    this.selectedDay.set(day);
    setTimeout(() =>
      document.getElementById('day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
    );
  }

  openSheet() {
    this.editing.set(null);
    this.sheetOpen.set(true);
  }

  edit(e: LeaveEntry) {
    this.editing.set(e);
    this.sheetOpen.set(true);
  }

  closeSheet() {
    this.sheetOpen.set(false);
  }

  async onSaved() {
    this.sheetOpen.set(false);
    await Promise.all([this.loadBoard(), this.loadMine()]);
  }

  async remove(e: LeaveEntry) {
    if (!confirm(`Remove your leave (${this.typeLabel(e.leave_type)}, starting ${e.start_date}) for good?`)) return;
    try {
      await firstValueFrom(this.api.delete(`/leave/${e.id}`));
      await Promise.all([this.loadBoard(), this.loadMine()]);
    } catch {
      this.error.set("Your leave wasn't removed. Try again.");
    }
  }

  typeLabel(t: LeaveType): string {
    return TYPE_LABEL[t];
  }

  firstName(full: string): string {
    return full.split(' ')[0];
  }
}
