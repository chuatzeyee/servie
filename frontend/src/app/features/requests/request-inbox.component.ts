import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { pageUrl } from '../../core/edition';
import { AuthService } from '../../core/auth.service';
import { RowsDirective } from '../../core/rows.directive';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';

interface IntakeRequest {
  id: number;
  requester_name: string;
  requester_email: string;
  location: string;
  summary: string;
  detail: string;
  status: string;
  converted_task_id: number | null;
  created_at: string;
}

@Component({
  selector: 'app-request-inbox',
  standalone: true,
  imports: [DatePipe, RowsDirective, SkeletonComponent],
  template: `
    <div class="page-head">
      <h1>Requests</h1>
    </div>

    @if (error()) {
      <div class="req-error enter" role="alert">{{ error() }}</div>
    }

    @if (requests() === null) {
      <app-skeleton [count]="3" [height]="104" />
    }
    <div appRows>
      @for (r of requests() ?? []; track r.id; let i = $index) {
        <div class="card req enter" [style.--i]="i < 10 ? i : 10" [class.dim]="r.status !== 'new'">
          <div class="req-main">
            <div class="req-top">
              <span class="req-summary">{{ r.summary }}</span>
              <span class="req-status" [attr.data-s]="r.status">{{ statusLabel(r.status) }}</span>
            </div>
            <div class="req-meta">
              {{ r.requester_name }} ({{ r.requester_email }})
              @if (r.location) {
                <span class="req-loc">at {{ r.location }}</span>
              }
              <span class="req-when mono">{{ r.created_at | date: 'd MMM, HH:mm' }}</span>
            </div>
            @if (r.detail) {
              <p class="req-detail">{{ r.detail }}</p>
            }
          </div>
          @if (r.status === 'new' && auth.can('requests', 'edit')) {
            <div class="req-actions">
              <button class="btn btn-primary" (click)="accept(r)" [disabled]="busy() === r.id">
                {{ busy() === r.id ? 'Accepting' : auth.can('tasks') ? 'Accept as task' : 'Accept' }}
              </button>
              <button class="btn btn-danger" (click)="decline(r)" [disabled]="busy() === r.id">
                Decline
              </button>
            </div>
          }
        </div>
      } @empty {
        @if (requests() !== null) {
          <p class="empty">
            No requests yet. Anyone with this link can send you one, without an account: <span class="mono">{{ formUrl }}</span>
          </p>
        }
      }
    </div>
  `,
  styles: [
    PAGE_HEAD_STYLES,
    `
      .req {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: var(--s4);
        padding: var(--s4);
        margin-bottom: var(--s3);
      }
      .req.dim {
        opacity: 0.55;
      }
      .req-main {
        flex: 1;
        min-width: 0;
      }
      .req-top {
        display: flex;
        align-items: center;
        gap: var(--s3);
      }
      .req-summary {
        font-size: 17px;
        font-weight: 600;
      }
      .req-status {
        flex: none;
        font-size: 12px;
        font-weight: 600;
        padding: 1px 8px;
        border-radius: 999px;
        border: 1px solid currentColor;
      }
      .req-status[data-s='new'] {
        color: var(--warn);
      }
      .req-status[data-s='accepted'] {
        color: var(--ok);
      }
      .req-status[data-s='declined'] {
        color: var(--ink-4);
      }
      .req-meta {
        margin-top: 6px;
        font-size: 14px;
        color: var(--ink-3);
        display: flex;
        gap: var(--s2);
        flex-wrap: wrap;
      }
      .req-when {
        color: var(--ink-3);
        font-size: 13px;
      }
      .req-detail {
        margin: var(--s2) 0 0;
        font-size: 14.5px;
        color: var(--ink-2);
        line-height: 1.55;
      }
      .req-actions {
        display: flex;
        flex-direction: column;
        gap: var(--s2);
        flex-shrink: 0;
      }
      .empty {
        color: var(--ink-3);
        font-size: 15px;
        overflow-wrap: anywhere;
      }
      .req-error {
        color: var(--danger);
        background: var(--danger-tint);
        border-radius: var(--r2);
        padding: var(--s3) var(--s4);
        font-size: 14px;
        margin-bottom: var(--s3);
      }
      @media (max-width: 600px) {
        .req {
          flex-direction: column;
          gap: var(--s3);
        }
        .req-top {
          align-items: flex-start;
          justify-content: space-between;
        }
        .req-actions {
          flex-direction: row;
          width: 100%;
        }
        .req-actions .btn {
          flex: 1;
        }
      }
    `,
  ],
})
export class RequestInboxComponent implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);
  auth = inject(AuthService);

  requests = signal<IntakeRequest[] | null>(null);
  busy = signal<number | null>(null);
  error = signal('');
  formUrl = pageUrl('/request');

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.api.get<IntakeRequest[]>('/intake').subscribe({
      next: (r) => this.requests.set(r),
      error: () => {
        this.requests.set([]);
        this.error.set("The requests didn't load. Refresh the page to try again.");
      },
    });
  }

  statusLabel(status: string): string {
    return status === 'new' ? 'New' : status === 'accepted' ? 'Accepted' : status === 'declined' ? 'Declined' : status;
  }

  async accept(r: IntakeRequest): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(r.id);
    this.error.set('');
    try {
      const res = await firstValueFrom(
        this.api.post<{ task_id: number | null }>(`/intake/${r.id}/accept`),
      );
      if (res.task_id === null) {
        this.reload(); // Tasks is switched off
      } else {
        this.router.navigate(['/board'], { queryParams: { task: res.task_id } });
      }
    } catch {
      this.error.set('A teammate already handled this request. The list is up to date again.');
      this.reload();
    } finally {
      this.busy.set(null);
    }
  }

  async decline(r: IntakeRequest): Promise<void> {
    if (this.busy() || !confirm(`Decline the request from ${r.requester_name}? You can't undo this.`)) {
      return;
    }
    this.busy.set(r.id);
    try {
      await firstValueFrom(this.api.post(`/intake/${r.id}/decline`));
    } catch {
      this.error.set('This request was already handled. The list is up to date again.');
    } finally {
      this.busy.set(null);
      this.reload();
    }
  }
}
