import { Component, OnInit, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucidePlay, lucidePlus, lucideX } from '@ng-icons/lucide';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { RowsDirective } from '../../core/rows.directive';
import { ActionItem, Huddle, Minutes } from '../../core/models';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { SkeletonComponent } from '../shared/skeleton.component';
import { HUDDLE_LIST_STYLES } from './huddle-list.styles';

@Component({
  selector: 'app-huddle-list',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink, NgIcon, RowsDirective, SkeletonComponent],
  providers: [provideIcons({ lucideChevronDown, lucidePlay, lucidePlus, lucideX })],
  template: `
    <div class="page-head">
      <h1>Huddles</h1>
      @if (auth.can('huddles', 'manage')) {
        <div class="page-actions">
          <button class="btn btn-primary" (click)="creating.set(!creating())" [attr.aria-expanded]="creating()"><ng-icon name="lucidePlus" size="18" aria-hidden="true" />New huddle</button>
        </div>
      }
    </div>

    @if (creating()) {
      <form class="card new-huddle enter" (ngSubmit)="create()">
        <div class="nh-title">
          <label class="field" for="nh-title">Title</label>
          <input id="nh-title" name="title" class="input" [(ngModel)]="newTitle" placeholder="e.g. {{ org.profile().short_name }} Huddle, 11 Jul" enterkeyhint="done" />
        </div>
        <div>
          <label class="field" for="nh-date">Date</label>
          <input id="nh-date" name="date" class="input" type="date" [(ngModel)]="newDate" />
        </div>
        <div class="nh-actions">
          <button type="button" class="btn" (click)="creating.set(false)">Cancel</button>
          <button type="submit" class="btn btn-primary" [disabled]="!newTitle.trim()">Create huddle</button>
        </div>
      </form>
    }

    @if (huddles() === null) {
      <app-skeleton [count]="3" [height]="112" />
    }
    <div class="hud-grid">
      @for (h of huddles() ?? []; track h.id; let i = $index) {
        <div class="card hud enter" [style.--i]="i < 10 ? i : 10" [class.expanded]="expanded() === h.id">
          <div
            class="hud-head"
            role="button"
            tabindex="0"
            [attr.aria-expanded]="expanded() === h.id"
            (click)="toggle(h)"
            (keydown.enter)="toggle(h)"
            (keydown.space)="$event.preventDefault(); toggle(h)"
          >
            <div class="hud-title-wrap">
              <h2>{{ h.title }}</h2>
              <div class="hud-meta">
                @if (h.scheduled_for) {
                  <span>{{ h.scheduled_for | date: 'EEE d MMM y' }}</span>
                }
                <span class="meta-pill">{{ h.items.length }} agenda item{{ h.items.length === 1 ? '' : 's' }}</span>
                @if (minuteCount(h.id) > 0) {
                  <span class="meta-pill has-minutes">Minutes saved</span>
                }
                <span class="hud-status" [attr.data-s]="h.status">{{ statusLabel(h.status) }}</span>
              </div>
            </div>
            <div class="hud-actions" (click)="$event.stopPropagation()">
              <a class="btn" [class.btn-primary]="h.status !== 'ended'" [routerLink]="['/huddles', h.id, 'present']"><ng-icon name="lucidePlay" size="16" aria-hidden="true" />Present</a>
              <ng-icon class="expand-hint" name="lucideChevronDown" size="20" aria-hidden="true" />
            </div>
          </div>

          @if (expanded() === h.id) {
            <div class="hud-body enter-fade">
              @if (auth.can('huddles', 'manage')) {
                <div class="agenda-tools">
                  @if (auth.can('tasks')) {
                    <button class="btn" (click)="autoAgenda(h)">
                      Auto-pick agenda
                    </button>
                  }
                  <div class="add-adhoc">
                    <input
                      class="input tool"
                      aria-label="New agenda item"
                      [(ngModel)]="adhocTitle"
                      placeholder="Add an agenda item"
                      enterkeyhint="done"
                      (keydown.enter)="addAdhoc(h)"
                    />
                    <button class="btn" (click)="addAdhoc(h)" [disabled]="!adhocTitle.trim()">
                      Add
                    </button>
                  </div>
                </div>
              }

              <h3>Agenda</h3>
              <ol class="agenda" appRows>
                @for (item of h.items; track item.id) {
                  <li>
                    <span class="agenda-src" [attr.data-src]="item.source">{{
                      item.source === 'auto' ? 'Auto' : item.source === 'shortlist' ? 'Shortlist' : 'Added'
                    }}</span>
                    <span class="agenda-title">{{ item.title }}</span>
                    @if (item.notes) {
                      <span class="agenda-notes">{{ item.notes }}</span>
                    }
                    @if (auth.can('huddles', 'manage')) {
                      <button class="icon-btn btn-ghost rm" (click)="removeItem(h, item.id)" aria-label="Remove item"><ng-icon name="lucideX" size="16" aria-hidden="true" /></button>
                    }
                  </li>
                } @empty {
                  <p class="empty">No agenda yet. {{ auth.can('tasks') ? 'Auto-pick it or add' : 'Add' }} items above.</p>
                }
              </ol>

              <h3>Minutes</h3>
              @for (m of minutes()[h.id]; track m.id) {
                <details class="minute" [open]="$first">
                  <summary>
                    <span class="minute-when">Recorded {{ m.created_at | date: 'EEE d MMM, HH:mm' }}</span>
                    <span class="chip">{{ m.model_used === 'azure' || m.model_used === 'openai' ? 'Cleaned up by AI' : 'Auto formatted' }}</span>
                  </summary>
                  <div class="minute-body">{{ m.cleaned_minutes }}</div>
                  <details class="raw">
                    <summary>Original transcript</summary>
                    <div class="minute-body raw-body">{{ m.raw_transcript }}</div>
                  </details>
                </details>
              } @empty {
                <p class="empty">
                  No minutes yet. Choose Present, then <strong>Record notes</strong>. When you stop recording,
                  the transcript is cleaned up and saved here.
                </p>
              }

              @if (actions()[h.id]?.length) {
                <h3>Action items</h3>
                @for (a of actions()[h.id]; track a.id) {
                  <div class="action-row">
                    <span class="action-text">{{ a.text }}</span>
                    @if (a.converted_task_id) {
                      <span class="chip ok-chip">Task created</span>
                    } @else if (auth.can('huddles', 'manage') && auth.can('tasks')) {
                      <button class="btn" (click)="toTask(h, a)">Make it a task</button>
                    }
                  </div>
                }
              }
            </div>
          }
        </div>
      } @empty {
        @if (huddles() !== null) {
          <p class="empty">No huddles yet. You'll find their agendas, minutes and action items here.</p>
        }
      }
    </div>
  `,
  styles: [PAGE_HEAD_STYLES, HUDDLE_LIST_STYLES],
})
export class HuddleListComponent implements OnInit {
  private api = inject(ApiService);
  auth = inject(AuthService);
  protected org = inject(OrgProfileService);

  huddles = signal<Huddle[] | null>(null);
  creating = signal(false);
  minutes = signal<Record<number, Minutes[] | undefined>>({});
  actions = signal<Record<number, ActionItem[] | undefined>>({});
  expanded = signal<number | null>(null);

  newTitle = '';
  newDate = '';
  adhocTitle = '';

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.api.get<Huddle[]>('/huddles').subscribe({ error: () => this.huddles.set([]), next: (hs) => {
      this.huddles.set(hs);
      // preload minutes counts so "minutes saved" shows on collapsed cards
      for (const h of hs) {
        this.loadMinutes(h.id);
      }
      // auto-expand the most recent huddle so nothing feels hidden
      if (hs.length && this.expanded() === null) {
        this.toggle(hs[0]);
      }
    } });
  }

  statusLabel(status: string): string {
    return status === 'live' ? 'Live' : status === 'ended' ? 'Ended' : 'Draft';
  }

  minuteCount(huddleId: number): number {
    return this.minutes()[huddleId]?.length ?? 0;
  }

  private loadMinutes(huddleId: number): void {
    this.api.get<Minutes[]>(`/huddles/${huddleId}/minutes`).subscribe((m) =>
      this.minutes.set({ ...this.minutes(), [huddleId]: m }),
    );
  }

  toggle(h: Huddle): void {
    if (this.expanded() === h.id) {
      this.expanded.set(null);
      return;
    }
    this.expanded.set(h.id);
    this.loadMinutes(h.id);
    this.api.get<ActionItem[]>(`/huddles/${h.id}/action-items`).subscribe((a) =>
      this.actions.set({ ...this.actions(), [h.id]: a }),
    );
  }

  async create(): Promise<void> {
    if (!this.newTitle.trim()) {
      return;
    }
    await firstValueFrom(
      this.api.post('/huddles', {
        title: this.newTitle.trim(),
        scheduled_for: this.newDate || null,
      }),
    );
    this.newTitle = '';
    this.newDate = '';
    this.creating.set(false);
    this.reload();
  }

  async autoAgenda(h: Huddle): Promise<void> {
    await firstValueFrom(this.api.post(`/huddles/${h.id}/agenda/auto`));
    this.reload();
  }

  async addAdhoc(h: Huddle): Promise<void> {
    if (!this.adhocTitle.trim()) {
      return;
    }
    await firstValueFrom(
      this.api.post(`/huddles/${h.id}/items`, { title: this.adhocTitle.trim(), source: 'adhoc' }),
    );
    this.adhocTitle = '';
    this.reload();
  }

  async removeItem(h: Huddle, itemId: number): Promise<void> {
    await firstValueFrom(this.api.delete(`/huddles/${h.id}/items/${itemId}`));
    this.reload();
  }

  async toTask(h: Huddle, a: ActionItem): Promise<void> {
    await firstValueFrom(this.api.post(`/huddles/action-items/${a.id}/to-task`));
    this.api.get<ActionItem[]>(`/huddles/${h.id}/action-items`).subscribe((items) =>
      this.actions.set({ ...this.actions(), [h.id]: items }),
    );
  }
}
