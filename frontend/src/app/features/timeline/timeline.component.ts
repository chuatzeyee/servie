import { Component, ElementRef, Injector, OnInit, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight } from '@ng-icons/lucide';
import { DatePipe } from '@angular/common';
import { Task } from '../../core/models';
import { TaskService } from '../tasks/task.service';
import { TaskDrawerComponent } from '../tasks/task-drawer.component';
import { COARSE_QUERY, PHONE_QUERY, mediaSignal } from '../shared/media';
import { PAGE_HEAD_STYLES, SEG_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { TIMELINE_STYLES } from './timeline.styles';

const DAY_MS = 86_400_000;
const DAY_PX = 34;

interface Bar {
  task: Task;
  left: number;
  width: number;
  clippedStart: boolean;
  clippedEnd: boolean;
  lane: number;
}

interface PersonRow {
  name: string;
  bars: Bar[];
  laneCount: number;
}

@Component({
  selector: 'app-timeline',
  standalone: true,
  imports: [DatePipe, TaskDrawerComponent, NgIcon, SkeletonComponent],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight })],
  template: `
    <div class="page-head">
      <div>
        <h1>Timeline</h1>
        <p class="sub">{{ windowStart | date: 'd MMM' }} to {{ windowEnd | date: 'd MMM y' }}</p>
      </div>
      <div class="page-actions seg zoom" role="group" aria-label="Change the dates shown">
        <button (click)="shift(-14)" aria-label="Two weeks earlier"><ng-icon name="lucideChevronLeft" size="18" aria-hidden="true" /><span class="zl">Earlier</span></button>
        <button (click)="goToday()">Today</button>
        <button (click)="shift(14)" aria-label="Two weeks later"><span class="zl">Later</span><ng-icon name="lucideChevronRight" size="18" aria-hidden="true" /></button>
      </div>
    </div>

    <div class="tl card enter-fade" [style.--label-w.px]="labelW()" [style.--bar-h.px]="barH()">
      @if (!loaded()) {
        <app-skeleton [count]="4" [height]="44" />
      } @else if (loadError()) {
        <div class="empty" role="alert">
          <p>Could not load tasks. Check your connection and try again.</p>
          <button class="btn btn-sm" (click)="load()">Try again</button>
        </div>
      } @else {
        <div class="tl-scroll" #scroller>
          <div class="tl-head" [style.width.px]="days.length * dayPx + labelW()">
            <div class="tl-label-spacer"></div>
            @for (d of days; track d.getTime()) {
              <div class="tl-day" [class.today]="isToday(d)" [class.weekend]="isWeekend(d)" [style.width.px]="dayPx">
                <span class="tl-day-n">{{ d | date: 'd' }}</span>
                <span class="tl-day-w">{{ d | date: 'EEEEE' }}</span>
              </div>
            }
          </div>

          @for (row of rows(); track row.name) {
            <div class="tl-row" [style.width.px]="days.length * dayPx + labelW()">
              <div class="tl-who" [attr.aria-label]="row.name" [title]="row.name">
                <span class="tl-name">{{ row.name }}</span>
                <span class="tl-avatar mono" aria-hidden="true">{{ initials(row.name) }}</span>
              </div>
              <div class="tl-canvas" [style.width.px]="days.length * dayPx" [style.height.px]="row.laneCount * lanePitch() + 12">
                @if (todayOffset !== null) {
                  <div class="tl-today-line" [style.left.px]="todayOffset"></div>
                }
                @for (bar of row.bars; track bar.task.id) {
                  <button
                    class="tl-bar"
                    [attr.data-status]="bar.task.status"
                    [class.clip-l]="bar.clippedStart"
                    [class.clip-r]="bar.clippedEnd"
                    [style.left.px]="bar.left"
                    [style.width.px]="bar.width"
                    [style.top.px]="bar.lane * lanePitch() + 8"
                    (click)="open(bar.task)"
                    [title]="bar.task.title"
                  >{{ bar.task.title }}</button>
                }
              </div>
            </div>
          }
        </div>
        <!-- outside the scroller so a phone never scrolls the message sideways -->
        @if (rows().length === 0) {
          <p class="empty">No tasks with dates in these weeks. Give a task a start and due date to see it here.</p>
        }
      }
    </div>

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved()" (deleted)="onSaved()" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, SEG_STYLES, TIMELINE_STYLES],
})
export class TimelineComponent implements OnInit {
  private taskService = inject(TaskService);

  private injector = inject(Injector);
  // phones get an initials column; touch screens get 44px bars. Both follow
  // rotation and resizes live instead of being read once at startup.
  private isPhone = mediaSignal(PHONE_QUERY);
  private isCoarse = mediaSignal(COARSE_QUERY);
  private scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  dayPx = DAY_PX;
  labelW = computed(() => (this.isPhone() ? 52 : 170));
  barH = computed(() => (this.isCoarse() ? 44 : 34));
  lanePitch = computed(() => this.barH() + 8);
  loaded = signal(false);
  loadError = signal(false);
  windowStart = this.startOfWeek(new Date(Date.now() - 7 * DAY_MS));
  windowEnd = new Date(this.windowStart.getTime() + 41 * DAY_MS);
  days: Date[] = [];
  todayOffset: number | null = null;

  tasks = signal<Task[]>([]);
  drawerOpen = signal(false);
  selected = signal<Task | null>(null);

  rows = computed<PersonRow[]>(() => {
    const byPerson = new Map<string, Bar[]>();
    for (const task of this.tasks()) {
      const bar = this.toBar(task);
      if (!bar) {
        continue;
      }
      const name = task.owner.full_name;
      if (!byPerson.has(name)) {
        byPerson.set(name, []);
      }
      byPerson.get(name)!.push(bar);
    }
    return [...byPerson.entries()]
      .map(([name, bars]) => {
        // greedy lane assignment so overlapping bars stack instead of hiding
        const sorted = [...bars].sort((a, b) => a.left - b.left);
        const laneEnds: number[] = [];
        for (const bar of sorted) {
          let lane = laneEnds.findIndex((end) => end <= bar.left);
          if (lane === -1) {
            lane = laneEnds.length;
            laneEnds.push(0);
          }
          bar.lane = lane;
          laneEnds[lane] = bar.left + bar.width + 4;
        }
        return { name, bars: sorted, laneCount: Math.max(laneEnds.length, 1) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  ngOnInit(): void {
    this.rebuildDays();
    this.load();
  }

  load(): void {
    this.loaded.set(false);
    this.loadError.set(false);
    this.taskService.list().subscribe({
      next: (tasks) => {
        this.tasks.set(tasks);
        this.loaded.set(true);
        afterNextRender(() => this.scrollToToday('instant'), { injector: this.injector });
      },
      error: () => {
        this.loadError.set(true);
        this.loaded.set(true);
      },
    });
  }

  initials(name: string): string {
    return name
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  /** Put today one day after the name column, so the current week is what a phone shows first. */
  private scrollToToday(behavior: ScrollBehavior): void {
    const el = this.scroller()?.nativeElement;
    // with no rows there is nothing to bring into view, so keep the window start visible
    if (!el || this.todayOffset === null || this.rows().length === 0) {
      return;
    }
    // only move when today is hidden under the name column or near the right edge
    const x = this.todayOffset - el.scrollLeft;
    const visibleW = el.clientWidth - this.labelW();
    if (x < this.dayPx || x > visibleW - this.dayPx * 3) {
      el.scrollTo({ left: Math.max(0, this.todayOffset - this.dayPx * 1.5), behavior });
    }
  }

  private startOfWeek(d: Date): Date {
    const copy = new Date(d.toDateString());
    copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7));
    return copy;
  }

  private rebuildDays(): void {
    const n = 42;
    this.days = Array.from(
      { length: n },
      (_, i) => new Date(this.windowStart.getTime() + i * DAY_MS),
    );
    this.windowEnd = this.days[n - 1];
    const today = new Date(new Date().toDateString()).getTime();
    const offsetDays = Math.floor((today - this.windowStart.getTime()) / DAY_MS);
    this.todayOffset =
      offsetDays >= 0 && offsetDays < n ? offsetDays * this.dayPx + this.dayPx / 2 : null;
  }

  private parseLocalDate(iso: string): Date {
    // 'YYYY-MM-DD' parses as UTC midnight via Date(); build a local-midnight
    // date instead so bars align with the locally-rendered day grid.
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private toBar(task: Task): Bar | null {
    const start = task.start_date ? this.parseLocalDate(task.start_date) : null;
    const end = task.end_date ? this.parseLocalDate(task.end_date) : null;
    if (!start && !end) {
      return null;
    }
    const s = (start ?? end)!.getTime();
    const e = (end ?? start)!.getTime();
    const winS = this.windowStart.getTime();
    const winE = this.windowEnd.getTime() + DAY_MS;
    if (e < winS || s >= winE) {
      return null;
    }
    const clampedS = Math.max(s, winS);
    const clampedE = Math.min(e + DAY_MS, winE);
    return {
      task,
      left: ((clampedS - winS) / DAY_MS) * this.dayPx,
      width: Math.max(((clampedE - clampedS) / DAY_MS) * this.dayPx - 2, 20),
      clippedStart: s < winS,
      clippedEnd: e + DAY_MS > winE,
      lane: 0,
    };
  }

  isToday(d: Date): boolean {
    return d.toDateString() === new Date().toDateString();
  }

  isWeekend(d: Date): boolean {
    return d.getDay() === 0 || d.getDay() === 6;
  }

  shift(days: number): void {
    this.windowStart = new Date(this.windowStart.getTime() + days * DAY_MS);
    this.rebuildDays();
    this.tasks.set([...this.tasks()]);
  }

  goToday(): void {
    this.windowStart = this.startOfWeek(new Date(Date.now() - 7 * DAY_MS));
    this.rebuildDays();
    this.tasks.set([...this.tasks()]);
    afterNextRender(() => this.scrollToToday('smooth'), { injector: this.injector });
  }

  open(task: Task): void {
    this.selected.set(task);
    this.drawerOpen.set(true);
  }

  onSaved(): void {
    this.drawerOpen.set(false);
    this.taskService.list().subscribe((tasks) => this.tasks.set(tasks));
  }
}
