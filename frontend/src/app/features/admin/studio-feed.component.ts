import { DatePipe, formatDate } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDownLeft,
  lucideArrowRight,
  lucideArrowUpRight,
  lucideBan,
  lucideCheck,
  lucideCircle,
  lucideCopy,
  lucideFlag,
  lucideKeyRound,
  lucideLink,
  lucideMail,
  lucidePackage,
  lucidePencil,
  lucidePlane,
  lucidePlay,
  lucidePlus,
  lucideRefreshCw,
  lucideSearch,
  lucideSettings,
  lucideSparkles,
  lucideSquare,
  lucideTrash2,
  lucideUnlink,
  lucideUpload,
} from '@ng-icons/lucide';
import { ApiService } from '../../core/api.service';
import { OrgProfileService, midSentence } from '../../core/org-profile.service';
import { poll } from '../../core/edition';
import { ADMIN_STYLES } from './admin-ui';
import { ACTION_META } from './people/activity-actions';

interface FeedItem {
  id: number;
  actor: { id: number; full_name: string } | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  entity_label: string;
  detail: Record<string, unknown>;
  at: string;
}

/** What the team has been doing, newest first. It asks for more by itself while it is open. */
@Component({
  selector: 'app-studio-feed',
  standalone: true,
  imports: [DatePipe, NgIcon],
  providers: [
    provideIcons({
      lucideArrowDownLeft,
      lucideArrowRight,
      lucideArrowUpRight,
      lucideBan,
      lucideCheck,
      lucideCircle,
      lucideCopy,
      lucideFlag,
      lucideKeyRound,
      lucideLink,
      lucideMail,
      lucidePackage,
      lucidePencil,
      lucidePlane,
      lucidePlay,
      lucidePlus,
      lucideRefreshCw,
      lucideSearch,
      lucideSettings,
      lucideSparkles,
      lucideSquare,
      lucideTrash2,
      lucideUnlink,
      lucideUpload,
    }),
  ],
  template: `
    <div class="bar">
      <div class="find">
        <ng-icon name="lucideSearch" size="16" aria-hidden="true" />
        <input class="input" type="search" placeholder="Person, task or asset" aria-label="Search the activity" autocomplete="off" [value]="text()" (input)="text.set(search.value)" #search />
      </div>
    </div>

    @for (group of grouped(); track group.day) {
      <section class="day">
        <h3>{{ group.day }}</h3>
        <ul class="rows">
          @for (it of group.items; track it.id) {
            <li class="event" [class.fresh]="lastSeenId > 0 && it.id > lastSeenId">
              <span class="e-icon" [attr.data-tone]="tone(it.action)"><ng-icon [name]="icon(it.action)" size="15" aria-hidden="true" /></span>
              <p>
                <strong>{{ it.actor?.full_name || 'System' }}</strong>
                {{ verb(it.action) }}
                @if (it.entity_label) {<span class="e-entity">{{ it.entity_label }}</span>}
              </p>
              <time [attr.datetime]="it.at">{{ it.at | date: 'HH:mm' }}</time>
            </li>
          }
        </ul>
      </section>
    } @empty {
      @if (failed()) {
        <p class="none" role="alert">Could not load the activity. The app will try again by itself.</p>
      } @else if (loaded()) {
        <p class="none">{{ text().trim() ? 'Nothing here matches, but older activity might.' : 'No activity yet. What your team does shows here.' }}</p>
      }
    }

    @if (hasMore() && items().length) {
      <div class="more"><button type="button" class="btn" (click)="loadMore()" [disabled]="loading()">{{ loading() ? 'Loading' : 'Show earlier activity' }}</button></div>
    }
  `,
  styles: [
    ADMIN_STYLES,
    `
      .find { position: relative; flex: 1 1 200px; max-width: 360px; }
      .find ng-icon { position: absolute; left: 12px; top: 50%; margin-top: -8px; color: var(--ink-3); pointer-events: none; }
      .bar .find .input { width: 100%; padding-left: 36px; padding-right: 10px; }
      h3 { margin: 0; padding: var(--s3) var(--s4) var(--s2); border-top: 1px solid var(--line-soft); color: var(--ink); font-size: 14.5px; font-weight: 600; }
      .event { display: flex; align-items: flex-start; gap: var(--s3); padding: var(--s2) var(--s4); border-bottom: 1px solid var(--line-soft); }
      .event:last-child { border-bottom: 0; }
      .event p { flex: 1; min-width: 0; margin: 0; padding-top: 4px; color: var(--ink-2); font-size: 14.5px; line-height: 1.45; overflow-wrap: anywhere; }
      .event strong { color: var(--ink); font-weight: 600; }
      .event time { flex: none; padding-top: 5px; color: var(--ink-3); font-size: 13.5px; font-variant-numeric: tabular-nums; }
      .e-entity { color: var(--ink); }
      .e-icon { flex: none; display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid var(--line); border-radius: 50%; background: var(--raise); color: var(--ink-3); }
      .e-icon[data-tone='ok'] { color: var(--ok); }
      .e-icon[data-tone='danger'] { color: var(--danger); }
      .e-icon[data-tone='warn'] { color: var(--warn); }
      .event.fresh { animation: land 600ms ease-out; }
      @keyframes land { from { background: var(--duty-tint); } to { background: transparent; } }
      .none { margin: 0; padding: var(--s6) var(--s4); border-top: 1px solid var(--line-soft); color: var(--ink-3); font-size: 14.5px; text-align: center; }
      .more { padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); }
      .more .btn { width: 100%; }
      @media (max-width: 720px) {
        .find { max-width: none; }
        h3 { padding-inline: var(--s3); }
        .event { padding-inline: var(--s3); }
      }
    `,
  ],
})
export class StudioFeedComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private readonly org = inject(OrgProfileService);

  items = signal<FeedItem[]>([]);
  loading = signal(false);
  loaded = signal(false);
  failed = signal(false);
  text = signal('');
  hasMore = signal(true);
  lastSeenId = 0;

  private timer: ReturnType<typeof setInterval> | null = null;

  /** By day, and of these only what has every word of the search in it. */
  grouped = computed(() => {
    const words = this.text().toLowerCase().split(/\s+/).filter(Boolean);
    const groups: { day: string; items: FeedItem[] }[] = [];
    for (const it of this.items()) {
      const about = `${it.actor?.full_name ?? 'System'} ${this.verb(it.action)} ${it.entity_label}`.toLowerCase();
      if (!words.every((word) => about.includes(word))) continue;
      // same 'Wed 30 Sep' form as every other date in the app (some locales print 'Sept')
      const day = formatDate(it.at, 'EEE d MMM', 'en-US');
      const last = groups[groups.length - 1];
      if (last?.day === day) last.items.push(it);
      else groups.push({ day, items: [it] });
    }
    return groups;
  });

  async ngOnInit() {
    await this.refresh();
    this.timer = poll(() => void this.refresh(), 15000);
  }

  ngOnDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh() {
    try {
      const latest = await firstValueFrom(this.api.get<FeedItem[]>('/activity', { limit: 50 }));
      const known = this.items();
      this.lastSeenId = known[0]?.id ?? 0;
      if (known.length) {
        const fresh = latest.filter((i) => i.id > known[0].id);
        if (fresh.length) this.items.set([...fresh, ...known]);
      } else {
        this.items.set(latest);
        this.hasMore.set(latest.length >= 50);
      }
      this.loaded.set(true);
      this.failed.set(false);
    } catch {
      this.failed.set(true); // shown only while there is nothing else to show; the next round tries again
    }
  }

  async loadMore() {
    const oldest = this.items()[this.items().length - 1];
    if (!oldest) return;
    this.loading.set(true);
    try {
      const older = await firstValueFrom(
        this.api.get<FeedItem[]>('/activity', { limit: 50, before_id: oldest.id }),
      );
      this.items.update((cur) => [...cur, ...older]);
      this.hasMore.set(older.length >= 50);
    } finally {
      this.loading.set(false);
    }
  }

  verb(action: string): string {
    const verb = ACTION_META[action]?.verb ?? action.replace(/_/g, ' ');
    return verb.replace('{item}', midSentence(this.org.words().storage_item));
  }

  icon(action: string): string {
    return ACTION_META[action]?.icon ?? 'lucideCircle';
  }

  tone(action: string): string {
    return ACTION_META[action]?.tone ?? '';
  }
}
