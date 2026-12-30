import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideSlidersHorizontal } from '@ng-icons/lucide';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDropList,
  moveItemInArray,
  transferArrayItem,
} from '@angular/cdk/drag-drop';
import {
  Subject,
  Subscription,
  catchError,
  debounceTime,
  firstValueFrom,
  of,
  switchMap,
} from 'rxjs';
import {
  STATUS_LABELS,
  Task,
  TaskStatus,
  User,
} from '../../core/models';
import { still } from '../../core/last-input';
import { ReferenceService } from '../../core/reference.service';
import { TaskService } from '../tasks/task.service';
import { BoardCardComponent } from './board-card.component';
import { TaskDrawerComponent } from '../tasks/task-drawer.component';
import { PAGE_HEAD_STYLES, SEG_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { BOARD_STYLES } from './board.styles';
import { SwipeTracker } from '../shared/gestures';

const COLUMNS: TaskStatus[] = ['backlog', 'in_progress', 'blocked', 'done'];
const EMPTY_LABELS: Record<TaskStatus, string> = {
  backlog: 'Nothing is waiting', in_progress: 'Nothing is in progress', blocked: 'Nothing is blocked', done: 'Nothing is done yet',
};

@Component({
  selector: 'app-board',
  standalone: true,
  imports: [FormsModule, NgIcon, CdkDropList, CdkDrag, BoardCardComponent, TaskDrawerComponent, SkeletonComponent],
  providers: [provideIcons({ lucidePlus, lucideSlidersHorizontal })],
  template: `
    <div class="page-head">
      <h1>Board</h1>
      <div class="page-actions">
        <button class="btn btn-primary" (click)="openNew()"><ng-icon name="lucidePlus" size="18" aria-hidden="true" />New task</button>
      </div>
    </div>

    <div class="filters">
      <input class="input tool search" type="search" enterkeyhint="search" aria-label="Search tasks" [(ngModel)]="search" (ngModelChange)="reload()" placeholder="Search tasks" />
      <button class="btn filters-btn" (click)="filtersOpen.set(true)" [attr.aria-expanded]="filtersOpen()">
        <ng-icon name="lucideSlidersHorizontal" size="18" aria-hidden="true" />Filters
        @if (activeFilters()) {
          <span class="badge">{{ activeFilters() }}</span>
        }
      </button>
      <div class="filter-scrim" [class.open]="filtersOpen()" (click)="filtersOpen.set(false)"></div>
      <div class="filter-set" [class.open]="filtersOpen()" [attr.role]="filtersOpen() ? 'dialog' : null" [attr.aria-label]="filtersOpen() ? 'Filters' : null">
        <div class="sheet-head">
          <h2>Filters</h2>
          <button class="btn btn-sm btn-ghost" (click)="clearFilters()" [disabled]="!activeFilters()">Clear</button>
        </div>
        <select class="input tool" aria-label="Person" [(ngModel)]="filterPerson" (ngModelChange)="reload()">
          <option value="">Everyone</option>
          @for (u of users(); track u.id) {
            <option [value]="u.id">{{ u.full_name }}</option>
          }
        </select>
        <select class="input tool" aria-label="Category" [(ngModel)]="filterCategory" (ngModelChange)="reload()">
          <option value="">All categories</option>
          @for (c of ref.categoryOptions(filterCategory); track c.key) {
            <option [value]="c.key">{{ c.name }}</option>
          }
        </select>
        <select class="input tool" aria-label="Tag" [(ngModel)]="filterTag" (ngModelChange)="reload()">
          <option value="">All tags</option>
          @for (t of tags(); track t) {
            <option [value]="t">{{ t }}</option>
          }
        </select>
        <button class="btn btn-lg btn-primary show-btn" (click)="filtersOpen.set(false)">Show tasks</button>
      </div>
    </div>

    <div class="seg lane-switch" role="tablist" aria-label="Lanes">
      @for (col of columns; track col) {
        <button role="tab" [class.on]="lane() === col" [attr.aria-selected]="lane() === col" (click)="pickLane(col)">
          {{ statusLabels[col] }}<span class="n">{{ loaded() ? byStatus()[col].length : '' }}</span>
        </button>
      }
    </div>

    <div class="lanes" #lanesEl [attr.data-dir]="laneDir()" (touchstart)="swipe.start($event)" (touchend)="onSwipe($event)">
      @for (col of columns; track col) {
        <section class="lane" [class.cur]="lane() === col" [attr.data-status]="col" [attr.aria-label]="statusLabels[col]">
          <header class="lane-head">
            <span class="lane-name">{{ statusLabels[col] }}</span>
            <span class="lane-count mono">{{ loaded() ? byStatus()[col].length : '' }}</span>
          </header>
          @if (!loaded()) {
            <app-skeleton class="lane-skel" [count]="3" [height]="96" />
          } @else {
            <div class="lane-body" cdkDropList [id]="col" [cdkDropListData]="byStatus()[col]" [cdkDropListConnectedTo]="columns" (cdkDropListDropped)="drop($event)">
              @for (task of byStatus()[col]; track task.id; let i = $index) {
                <div class="card-wrap" [class.landed]="landed() === task.id" (animationend)="landed.set(null)" cdkDrag [cdkDragData]="task" [cdkDragStartDelay]="{ touch: 250, mouse: 0 }" role="button" tabindex="0" [attr.aria-label]="cardLabel(task)"
                  (click)="open(task)" (keydown.enter)="open(task)" (keydown.space)="open(task); $event.preventDefault()">
                  <app-board-card [class.enter]="fresh()" [style.--i]="i < 10 ? i : 10" [task]="task" />
                </div>
              }
              @if (!byStatus()[col].length) {
                <div class="lane-empty">{{ search.trim() || activeFilters() ? 'No tasks match' : emptyLabels[col] }}</div>
              }
            </div>
          }
        </section>
      }
    </div>

    @if (drawerOpen()) {
      <app-task-drawer [task]="selected()" (close)="drawerOpen.set(false)" (saved)="onSaved($event)" (deleted)="onSaved()" />
    }
  `,
  styles: [PAGE_HEAD_STYLES, SEG_STYLES, BOARD_STYLES],
})
export class BoardComponent implements OnInit, OnDestroy {
  private taskService = inject(TaskService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  protected readonly ref = inject(ReferenceService);

  columns = COLUMNS;
  statusLabels = STATUS_LABELS;
  emptyLabels = EMPTY_LABELS;

  tasks = signal<Task[]>([]);
  loaded = signal(false);
  /** only the first cards of a visit enter; what is dropped, searched or filtered is there at once */
  fresh = signal(true);
  /** the task just saved, until its ring has faded */
  landed = signal<number | null>(null);
  private saved: number | null = null;
  filtersOpen = signal(false);
  /** phone view shows one lane at a time */
  lane = signal<TaskStatus>('backlog');
  laneDir = signal<'next' | 'prev' | null>(null);
  private lanesEl = viewChild<ElementRef<HTMLElement>>('lanesEl');
  readonly swipe = new SwipeTracker();
  users = signal<User[]>([]);
  tags = signal<string[]>([]);
  drawerOpen = signal(false);
  selected = signal<Task | null>(null);

  search = '';
  filterPerson = '';
  filterCategory = '';
  filterTag = '';

  private filterCount = signal(0);
  activeFilters = this.filterCount.asReadonly();

  byStatus = computed(() => {
    const map: Record<TaskStatus, Task[]> = {
      backlog: [],
      in_progress: [],
      blocked: [],
      done: [],
    };
    for (const t of this.tasks()) {
      map[t.status].push(t);
    }
    return map;
  });

  private reload$ = new Subject<void>();
  private sub?: Subscription;

  ngOnInit(): void {
    // switchMap cancels the in-flight request, so a stale response can never
    // overwrite the result of a newer filter/search.
    this.sub = this.reload$
      .pipe(
        debounceTime(150),
        switchMap(() =>
          this.taskService
            .list({
              q: this.search || undefined,
              involving: this.filterPerson ? Number(this.filterPerson) : undefined,
              category: this.filterCategory || undefined,
              tag: this.filterTag || undefined,
            })
            // keep the stream alive if one request fails: return null so we skip the update
            .pipe(catchError(() => of(null))),
        ),
      )
      .subscribe((tasks) => {
        if (tasks) {
          if (this.loaded()) this.fresh.set(false);
          this.landed.set(this.saved);
          this.saved = null;
          this.tasks.set(tasks);
        }
        this.loaded.set(true);
      });
    this.reload();
    void this.ref.load();
    this.taskService.users().subscribe((u) => this.users.set(u));
    this.taskService.tags().subscribe((t) => this.tags.set(t));
    // deep link: /board?task=123 opens the drawer (bell + request accept land
    // here). Subscribe (not snapshot) so navigating board->board?task= reacts.
    this.route.queryParamMap.subscribe((params) => {
      const taskParam = params.get('task');
      if (taskParam) {
        this.taskService.get(Number(taskParam)).subscribe((full) => {
          this.selected.set(full);
          this.drawerOpen.set(true);
          this.router.navigate([], { queryParams: {}, replaceUrl: true });
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  reload(): void {
    this.filterCount.set([this.filterPerson, this.filterCategory, this.filterTag].filter(Boolean).length);
    this.reload$.next();
  }

  clearFilters(): void {
    this.filterPerson = '';
    this.filterCategory = '';
    this.filterTag = '';
    this.reload();
  }

  pickLane(col: TaskStatus): void {
    const from = COLUMNS.indexOf(this.lane());
    const to = COLUMNS.indexOf(col);
    if (from === to) {
      return;
    }
    this.fresh.set(false); // the lane slides in, its cards with it
    this.laneDir.set(to > from ? 'next' : 'prev');
    this.lane.set(col);
    // bring the top of the new lane into view if the user had scrolled down the old one
    const el = this.lanesEl()?.nativeElement;
    const scroller = el?.closest<HTMLElement>('.main');
    if (el && scroller) {
      const sticky = (el.previousElementSibling as HTMLElement | null)?.offsetHeight ?? 0;
      const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - sticky - 12;
      if (offset < 0) {
        scroller.scrollTop += offset;
      }
    }
  }

  /** phones: swiping the lane body moves to the next or previous lane */
  onSwipe(e: TouchEvent): void {
    const i = COLUMNS.indexOf(this.lane()) + this.swipe.end(e);
    if (i >= 0 && i < COLUMNS.length) {
      this.pickLane(COLUMNS[i]);
    }
  }

  /** What the card says at a glance, with the whole title: a card shows two lines of it. */
  cardLabel(t: Task): string {
    return [
      t.title, this.ref.categoryName(t.category), t.priority === 'urgent' ? 'urgent' : '', t.owner.full_name,
      t.blocked_on ? `blocked on ${t.blocked_on}` : '',
    ].filter(Boolean).join(', ');
  }

  open(task: Task): void {
    this.selected.set(task);
    this.drawerOpen.set(true);
  }

  openNew(): void {
    this.selected.set(null);
    this.drawerOpen.set(true);
  }

  onSaved(task?: Task): void {
    this.saved = task && !still() ? task.id : null;
    this.drawerOpen.set(false);
    this.reload();
  }

  async drop(event: CdkDragDrop<Task[]>): Promise<void> {
    this.fresh.set(false);
    const task = event.item.data as Task;
    if (event.previousContainer === event.container) {
      moveItemInArray(event.container.data, event.previousIndex, event.currentIndex);
      return;
    }
    transferArrayItem(
      event.previousContainer.data,
      event.container.data,
      event.previousIndex,
      event.currentIndex,
    );
    const newStatus = event.container.id as TaskStatus;
    // optimistic: snapshot allows revert on failure
    const before = task.status;
    task.status = newStatus;
    try {
      await firstValueFrom(this.taskService.setStatus(task.id, newStatus));
    } catch {
      task.status = before;
      this.reload();
    }
  }
}
