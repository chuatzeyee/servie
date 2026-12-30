import { Component, ElementRef, computed, effect, inject, viewChildren } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideHistory, lucideListChecks, lucideNetwork, lucideSettings2, lucideShieldCheck, lucideUsers } from '@ng-icons/lucide';
import { PAGE_HEAD_STYLES } from '../shared/page-styles';
import { AccessTabComponent } from './access-tab.component';
import { HistoryTabComponent } from './history-tab.component';
import { ListsTabComponent } from './lists-tab.component';
import { PeopleTabComponent } from './people-tab.component';
import { SettingsTabComponent } from './settings-tab.component';
import { TeamsTabComponent } from './teams-tab.component';

export type AdminTab = 'people' | 'teams' | 'access' | 'lists' | 'settings' | 'history';

interface TabDef {
  key: AdminTab;
  label: string;
  icon: string;
  /** What the section is for, under the page's title. */
  about: string;
}

/** Admin: tab shell driven by `?tab=`. People, Teams & Roles, Access, Lists, Settings, History. */
@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [
    NgIcon,
    PeopleTabComponent,
    TeamsTabComponent,
    AccessTabComponent,
    ListsTabComponent,
    SettingsTabComponent,
    HistoryTabComponent,
  ],
  providers: [provideIcons({ lucideHistory, lucideListChecks, lucideNetwork, lucideSettings2, lucideShieldCheck, lucideUsers })],
  template: `
    <div class="page-head">
      <div>
        <h1>Admin</h1>
        <p class="sub">{{ current().about }}</p>
      </div>
    </div>

    <nav class="tabs" aria-label="Admin sections">
      @for (t of tabs; track t.key) {
        <button #tabButton type="button" [class.on]="tab() === t.key" [attr.aria-current]="tab() === t.key ? 'page' : null" (click)="setTab(t.key)">
          <ng-icon [name]="t.icon" size="16" aria-hidden="true" />{{ t.label }}
        </button>
      }
    </nav>

    @switch (tab()) {
      @case ('teams') {
        <app-teams-tab />
      }
      @case ('access') {
        <app-access-tab />
      }
      @case ('lists') {
        <app-lists-tab />
      }
      @case ('settings') {
        <app-settings-tab />
      }
      @case ('history') {
        <app-history-tab />
      }
      @default {
        <app-people-tab />
      }
    }
  `,
  styles: [
    PAGE_HEAD_STYLES,
    `
      .page-head { margin-bottom: var(--s3); }
      /* one row at every width: on a phone it scrolls, and the open section is brought into sight */
      .tabs {
        display: flex; gap: 4px; margin: 0 calc(-1 * var(--s1)) var(--s4); padding: 4px var(--s1);
        overflow-x: auto; scrollbar-width: none; overscroll-behavior-x: contain;
      }
      .tabs::-webkit-scrollbar { display: none; }
      .tabs button {
        flex: none; display: inline-flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 14px;
        border: 1px solid transparent; border-radius: var(--r2); background: none; color: var(--ink-3);
        font: inherit; font-size: 15px; font-weight: 500; white-space: nowrap; cursor: pointer;
        transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
      }
      .tabs button.on { background: var(--duty-tint); box-shadow: var(--neu-latched); color: var(--ink); font-weight: 600; }
      .tabs button.on ng-icon { color: var(--duty); }
      .tabs button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
      @media (hover: hover) { .tabs button:not(.on):hover { background: var(--line-soft); color: var(--ink); } }
      @media (pointer: coarse) { .tabs button { min-height: 44px; } }
      @media (max-width: 720px) {
        .tabs { margin-inline: -14px; padding-inline: 14px; mask-image: linear-gradient(90deg, transparent, #000 14px calc(100% - 28px), transparent); }
      }
    `,
  ],
})
export class AdminComponent {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private params = toSignal(this.route.queryParamMap);

  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('tabButton');

  readonly tabs: TabDef[] = [
    { key: 'people', label: 'People', icon: 'lucideUsers', about: 'Who is in your team, what they do and what they can see.' },
    { key: 'teams', label: 'Teams & Roles', icon: 'lucideNetwork', about: 'How your team is organised, and the job titles in it.' },
    { key: 'access', label: 'Access', icon: 'lucideShieldCheck', about: 'What each profile lets people open and change.' },
    { key: 'lists', label: 'Lists', icon: 'lucideListChecks', about: 'The choices people pick from, such as task categories and sites.' },
    { key: 'settings', label: 'Settings', icon: 'lucideSettings2', about: 'Your organisation, its modules and its data.' },
    { key: 'history', label: 'History', icon: 'lucideHistory', about: 'Every change to people, access and settings, newest first.' },
  ];

  readonly tab = computed((): AdminTab => (this.params()?.get('tab') as AdminTab | null) ?? 'people');
  readonly current = computed(() => this.tabs.find((t) => t.key === this.tab()) ?? this.tabs[0]);

  constructor() {
    effect(() => {
      const at = this.tabs.indexOf(this.current());
      this.buttons()[at]?.nativeElement.scrollIntoView({ block: 'nearest', inline: 'center' });
    });
  }

  setTab(tab: AdminTab): void {
    this.router.navigate([], { queryParams: { tab }, queryParamsHandling: 'merge' });
  }
}
