import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBell, lucideX } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../core/api.service';
import { SheetDragDirective } from '../core/sheet-drag.directive';
import { User } from '../core/models';
import { poll } from '../core/edition';

interface AppNotification {
  id: number;
  kind: string;
  text: string;
  task_id: number | null;
  actor: User | null;
  read_at: string | null;
  created_at: string;
}

type PanelState = 'closed' | 'open' | 'closing';
const EXIT_MS = 240;

/**
 * Bell + notifications panel. Desktop: a popover under the bell. Tablets: a panel dropping
 * from the top bar. Phones (<= 600px): a bottom sheet that drags down to dismiss.
 */
@Component({
  selector: 'app-notification-bell',
  standalone: true,
  imports: [DatePipe, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideBell, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    <button
      type="button"
      class="icon-btn bell"
      (click)="toggle()"
      [attr.aria-expanded]="state() === 'open'"
      [attr.aria-label]="unread() > 0 ? 'Notifications, ' + unread() + ' unread' : 'Notifications'"
    >
      <ng-icon name="lucideBell" size="19" aria-hidden="true" />
      @for (n of badge(); track n) {
        <span class="badge mono" aria-hidden="true">{{ n }}</span>
      }
    </button>

    @if (state() !== 'closed') {
      <div class="scrim" [class.closing]="state() === 'closing'" (click)="close()"></div>
      <div
        class="panel"
        role="dialog"
        aria-label="Notifications"
        [class.pop-in]="state() === 'open'"
        [class.pop-out]="state() === 'closing'"
        [class.closing]="state() === 'closing'"
        appSheetDrag
        (dismiss)="close()"
      >
        <div class="grab" data-drag-handle aria-hidden="true"></div>
        <header class="head" data-drag-handle>
          <span class="title">Notifications</span>
          @if (unread() > 0) {
            <button type="button" class="btn btn-sm btn-ghost" (click)="readAll()">Mark all as read</button>
          }
          <button type="button" class="icon-btn close" (click)="close()" aria-label="Close notifications">
            <ng-icon name="lucideX" size="16" aria-hidden="true" />
          </button>
        </header>
        <div class="list">
          @for (n of items(); track n.id) {
            <button type="button" class="item" [class.unread]="!n.read_at" (click)="openItem(n)">
              <span class="kind" [attr.data-k]="n.kind" aria-hidden="true"></span>
              <span class="body">
                <span class="text">{{ n.text }}</span>
                <span class="when mono">{{ n.created_at | date: 'd MMM, HH:mm' }}</span>
              </span>
            </button>
          } @empty {
            <p class="empty">No notifications yet. You'll see mentions, assignments and reminders here.</p>
          }
        </div>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: block; }
    /* above the sidebar's fold handle beside it, so a tap on the badge never folds the sidebar */
    .bell { position: relative; z-index: calc(var(--z-rail) + 1); }
    .badge {
      position: absolute; top: -4px; right: -5px; min-width: 20px; height: 20px; padding: 0 5px;
      display: inline-flex; align-items: center; justify-content: center;
      border-radius: 999px; border: 2px solid var(--void); background: var(--danger); color: #fff;
      font-size: 12px; font-weight: 700; line-height: 1;
      animation: enter-scale var(--dur-2) var(--ease-out) backwards;
    }
    .scrim { position: fixed; inset: 0; z-index: var(--z-popover); }
    .panel {
      /* desktop: fixed beside the sidebar, whichever width it has (--side-w, set by the shell), and
         clear of its fold handle; the sidebar clips its overflow, so an absolute panel would be cut */
      --pop-origin: top left;
      position: fixed; left: calc(var(--side-w, 280px) + var(--s5)); top: var(--s3); z-index: calc(var(--z-popover) + 1);
      display: flex; flex-direction: column; width: 360px; max-height: min(520px, calc(100dvh - 120px));
      background: var(--raise); border: 1px solid var(--line-strong); border-radius: var(--r3);
      box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
    }
    .grab { display: none; }
    .head {
      display: flex; align-items: center; gap: var(--s1); padding: var(--s2) var(--s2) var(--s2) var(--s4);
      border-bottom: 1px solid var(--line-soft);
    }
    .title { flex: 1; font-size: 15px; font-weight: 600; }
    .close { display: none; }
    .list { overflow-y: auto; overscroll-behavior: contain; padding: var(--s1); }
    .item {
      display: flex; gap: var(--s3); width: 100%; padding: var(--s3); border: 0; border-radius: var(--r2);
      background: none; color: var(--ink); font-family: var(--font-ui); text-align: left; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out);
    }
    .item + .item { margin-top: 2px; }
    .item.unread { background: var(--duty-tint); }
    .item:active { background: var(--panel); }
    .kind { width: 8px; height: 8px; margin-top: 7px; flex-shrink: 0; border-radius: 50%; background: var(--ink-4); }
    .kind[data-k='mention'] { background: var(--duty); }
    .kind[data-k='assigned'] { background: var(--ok); }
    .kind[data-k='stale_blocked'], .kind[data-k='approval_due'] { background: var(--warn); }
    .kind[data-k='request_new'] { background: var(--danger); }
    .kind[data-k='ticket_digest'] { background: var(--c-enquiry); }
    .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .text { font-size: 14px; line-height: 1.45; }
    .when { font-size: 12px; color: var(--ink-3); }
    .empty { margin: 0; padding: var(--s5) var(--s4); color: var(--ink-3); font-size: 14px; text-align: center; }
    @media (hover: hover) {
      .item:hover { background: var(--panel); }
    }
    @media (max-width: 1000px) {
      .panel {
        --pop-origin: top right;
        position: fixed; left: auto; width: min(400px, calc(100vw - 2 * var(--s3)));
        top: calc(var(--mobile-top-h) + env(safe-area-inset-top, 0px) - 4px);
        right: max(var(--s3), env(safe-area-inset-right, 0px));
      }
    }
    @media (max-width: 600px) {
      .scrim { z-index: var(--z-sheet); background: rgba(10, 8, 6, 0.6); animation: enter-fade var(--dur-2) var(--ease-out) backwards; }
      .scrim.closing { animation: exit-fade var(--dur-2) var(--ease-out) forwards; }
      .panel, .panel.pop-in, .panel.pop-out {
        top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 85dvh; z-index: calc(var(--z-sheet) + 1);
        border-bottom: 0; border-radius: 20px 20px 0 0; background: var(--panel);
        box-shadow: 0 24px 0 var(--panel), 0 -16px 48px rgba(0, 0, 0, 0.45);
        padding-bottom: env(safe-area-inset-bottom, 0px);
        animation: sheet-up var(--dur-3) var(--ease-out) backwards;
      }
      .panel.closing { animation: sheet-down var(--dur-2) var(--ease-out) forwards; }
      .grab { display: flex; justify-content: center; padding: 10px 0 4px; touch-action: none; }
      .grab::before { content: ''; width: 40px; height: 4px; border-radius: 999px; background: var(--line-strong); }
      .head { touch-action: none; padding: var(--s1) var(--s3) var(--s3) var(--s4); }
      .close { display: inline-flex; }
    }
  `,
})
export class NotificationBellComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);

  readonly state = signal<PanelState>('closed');
  readonly items = signal<AppNotification[]>([]);
  readonly unread = signal(0);
  /** one-element list keyed by the label, so the badge pops in again whenever the count changes */
  protected readonly badge = computed(() => {
    const n = this.unread();
    return n > 0 ? [n > 9 ? '9+' : String(n)] : [];
  });
  private timer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    this.refresh();
    this.timer = poll(() => this.refresh(), 60_000);
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  refresh(): void {
    this.api
      .get<{ items: AppNotification[]; unread: number }>('/notifications')
      .subscribe((d) => {
        this.items.set(d.items);
        this.unread.set(d.unread);
      });
  }

  toggle(): void {
    if (this.state() === 'open') {
      this.close();
      return;
    }
    this.state.set('open');
    this.refresh();
  }

  close(): void {
    if (this.state() !== 'open') {
      return;
    }
    this.state.set('closing');
    setTimeout(() => this.state.set('closed'), EXIT_MS);
  }

  async readAll(): Promise<void> {
    await firstValueFrom(this.api.post('/notifications/read-all'));
    this.refresh();
  }

  async openItem(n: AppNotification): Promise<void> {
    if (!n.read_at) {
      await firstValueFrom(this.api.post(`/notifications/${n.id}/read`));
    }
    this.close();
    this.refresh();
    if (n.kind === 'request_new') {
      this.router.navigate(['/requests']);
    } else if (n.kind === 'ticket_digest') {
      this.router.navigate(['/tickets/reports']);
    } else if (n.task_id) {
      this.router.navigate(['/board'], { queryParams: { task: n.task_id } });
    }
  }
}
