import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBuilding2, lucideCalendarDays, lucideCheck, lucideDatabase, lucideLayoutGrid, lucideLink, lucideSparkles, lucideTag, lucideUserPlus,
} from '@ng-icons/lucide';
import { AuthService } from '../../core/auth.service';
import { HOSTED } from '../../core/edition';
import { AccessModuleDef, AccessProfileSummary } from '../../core/models';
import { prefersReducedMotion } from '../shared/media';
import { SkeletonComponent } from '../shared/skeleton.component';
import { AccessService } from './access.service';
import { ADMIN_STYLES } from './admin-ui';
import { ModulesCardComponent } from './modules-card.component';
import { HostedCardsComponent } from './optional.cards';
import { OrgProfileCardComponent } from './org-profile-card.component';
import { SampleDataCardComponent } from './sample-data-card.component';
import { CalendarCardComponent } from './settings/calendar-card.component';
import { JoiningCardComponent } from './settings/joining-card.component';
import { guardWhileOpen } from './settings/leave-guard';
import { LinesCardComponent, TICKET_SYSTEM, WORDS } from './settings/lines-card.component';
import { SettingsDraft } from './settings/settings-draft';
import { SettingsService } from './settings.service';

interface Section {
  /** The id of its element on the page. */
  readonly id: string;
  readonly label: string;
  readonly icon: string;
}

const SECTIONS: readonly Section[] = [
  { id: 'set-organisation', label: 'Organisation', icon: 'lucideBuilding2' },
  { id: 'set-calendar', label: 'Calendar', icon: 'lucideCalendarDays' },
  { id: 'set-words', label: 'Names in the app', icon: 'lucideTag' },
  { id: 'set-tickets', label: 'Ticket system', icon: 'lucideLink' },
  { id: 'set-joining', label: HOSTED ? 'New people' : 'Accounts', icon: 'lucideUserPlus' },
  { id: 'set-modules', label: 'Modules', icon: 'lucideLayoutGrid' },
];
const AI: Section = { id: 'set-ai', label: 'AI', icon: 'lucideSparkles' };
const DATA: Section = { id: 'set-data', label: 'Data', icon: 'lucideDatabase' };
/** A section is the one being read once its top has come this near to the top of the window. */
const READING_LINE_PX = 180;
const SAVED_FOR_MS = 2500;

/**
 * Settings: its sections, with an index beside them on a desk. What is typed or chosen waits in SettingsDraft until
 * the save bar sends it, all together; what has an endpoint of its own (logo, modules, AI, data) is
 * saved at once, and says so.
 */
@Component({
  selector: 'app-settings-tab',
  standalone: true,
  imports: [
    CalendarCardComponent, HostedCardsComponent, JoiningCardComponent, LinesCardComponent, ModulesCardComponent, NgIcon,
    OrgProfileCardComponent, SampleDataCardComponent, SkeletonComponent,
  ],
  providers: [
    SettingsDraft,
    provideIcons({ lucideBuilding2, lucideCalendarDays, lucideCheck, lucideDatabase, lucideLayoutGrid, lucideLink, lucideSparkles, lucideTag, lucideUserPlus }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'beforeUnload($event)' },
  template: `
    @if (loadFailed()) {
      <section class="card panel"><div class="empty first" role="alert">
        <strong>The settings could not be loaded</strong><p>Check your connection and try again.</p>
        <button type="button" class="btn" (click)="load()">Try again</button>
      </div></section>
    } @else if (!draft.saved()) {
      <app-skeleton [count]="4" [height]="150" />
    } @else {
      <div class="layout">
        <nav class="index" aria-label="Settings sections">
          @for (s of sections(); track s.id) {
            <button type="button" [class.on]="reading() === s.id" [attr.aria-current]="reading() === s.id ? 'true' : null" (click)="open(s.id)">
              <ng-icon [name]="s.icon" size="16" aria-hidden="true" />{{ s.label }}
            </button>
          }
        </nav>

        <div class="sections">
          <app-org-profile-card id="set-organisation" />
          <app-calendar-card id="set-calendar" />
          <app-lines-card id="set-words" title="Names used in the app" about="Use the names your team uses. Once you save a new name, everyone sees it." [fields]="words" />
          <app-lines-card id="set-tickets" title="Ticket system" about="The system your tickets come from, if you use another one for them." [fields]="ticketSystem" />
          <app-joining-card id="set-joining" [profiles]="profiles()" />
          <app-modules-card id="set-modules" [settings]="draft.saved()!" [modules]="modules()" (settingsChange)="draft.accept($event)" />
          @if (!hosted) {<app-sample-data-card id="set-data" (offered)="sample.set($event)" />}
          <app-hosted-cards />

          @if (draft.changed().length || justSaved()) {
            <div class="savebar" role="region" aria-label="Unsaved changes">
              @if (draft.changed().length; as n) {
                <div class="what">
                  <strong>{{ n === 1 ? '1 change' : n + ' changes' }} not saved</strong>
                  @if (draft.failed()) {<span class="why" role="alert">{{ draft.failed() }}</span>} @else {<span>{{ draft.changedNames() }}</span>}
                </div>
                <div class="acts">
                  <button type="button" class="btn btn-ghost discard" [disabled]="draft.busy()" (click)="draft.discard()">Discard</button>
                  <button type="button" class="btn btn-primary save" [disabled]="draft.busy()" (click)="save()">{{ draft.busy() ? 'Saving' : 'Save' }}</button>
                </div>
              } @else {
                <span class="done"><ng-icon name="lucideCheck" size="18" aria-hidden="true" />Saved</span>
              }
            </div>
          }
        </div>
      </div>
    }
    <span class="sr-only" role="status">{{ justSaved() ? 'Settings saved' : '' }}</span>
  `,
  styles: [
    ADMIN_STYLES,
    `
      :host { display: block; position: relative; }
      .empty.first { border-top: 0; }
      .layout { display: grid; grid-template-columns: 184px minmax(0, 1fr); align-items: start; gap: var(--s5); }
      .index { position: sticky; top: 0; display: grid; gap: 2px; }
      .index button {
        display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 12px; border: 0; border-radius: var(--r2);
        background: none; color: var(--ink-3); font: inherit; font-size: 14.5px; font-weight: 500; text-align: left; cursor: pointer;
        transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
      }
      .index ng-icon { flex: none; }
      .index button.on { background: var(--duty-tint); color: var(--ink); font-weight: 600; }
      .index button.on ng-icon { color: var(--duty); }
      .index button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
      @media (hover: hover) { .index button:not(.on):hover { background: var(--line-soft); color: var(--ink); } }
      @media (pointer: coarse) { .index button { min-height: 44px; } }
      .sections { min-width: 0; }
      .sections > * { scroll-margin-top: var(--s2); }
      /* the page's own padding already keeps it off the edge, and off the phone's bar */
      .savebar { bottom: calc(var(--s3) - var(--s6)); margin: 0; min-height: 60px; }
      @media (max-width: 1000px) { .savebar { bottom: calc(var(--s2) - var(--s5)); } }
      .what { min-width: 0; font-size: 14px; line-height: 1.4; }
      .what strong { display: block; color: var(--ink); font-size: 15px; font-weight: 600; }
      .what span { display: block; overflow: hidden; color: var(--ink-3); text-overflow: ellipsis; white-space: nowrap; }
      .what .why { color: var(--danger); white-space: normal; }
      .acts { flex: none; display: flex; gap: var(--s2); }
      .done { display: flex; align-items: center; gap: var(--s2); color: var(--ink); font-size: 15px; font-weight: 600; }
      .done ng-icon { color: var(--ok); }
      /* under a tablet's width the index would take the room of the fields: the sections simply follow each other */
      @media (max-width: 860px) { .layout { grid-template-columns: minmax(0, 1fr); } .index { display: none; } }
      @media (max-width: 420px) { .savebar { padding-left: var(--s3); } .acts { gap: 0; } }
      @media (pointer: coarse) { .acts .btn { min-height: 44px; } }
    `,
  ],
})
export class SettingsTabComponent implements OnInit {
  private readonly settings = inject(SettingsService);
  private readonly access = inject(AccessService);
  private readonly auth = inject(AuthService);
  private readonly zone = inject(NgZone);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly draft = inject(SettingsDraft);

  protected readonly hosted = HOSTED;
  protected readonly words = WORDS;
  protected readonly ticketSystem = TICKET_SYSTEM;
  protected readonly modules = signal<AccessModuleDef[]>([]);
  protected readonly profiles = signal<AccessProfileSummary[]>([]);
  protected readonly loadFailed = signal(false);
  protected readonly justSaved = signal(false);
  /** Whether sample data is offered; in Servie it is among the organisation's data, which is always there. */
  protected readonly sample = signal(false);
  protected readonly sections = computed(() => [...SECTIONS, ...(HOSTED ? [AI] : []), ...(HOSTED || this.sample() ? [DATA] : [])]);
  protected readonly reading = signal(SECTIONS[0].id);
  /** Until when the index stays on what was pressed in it, while the page scrolls there. */
  private heldUntil = 0;
  private savedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const destroyed = inject(DestroyRef);
    const route = inject(ActivatedRoute, { optional: true })?.routeConfig;
    if (route) destroyed.onDestroy(guardWhileOpen(route, () => this.mayLeave()));
    const onScroll = (): void => this.follow();
    // the page scrolls inside the shell, not in the window: scroll events do not bubble, but they are captured
    this.zone.runOutsideAngular(() => document.addEventListener('scroll', onScroll, { capture: true, passive: true }));
    destroyed.onDestroy(() => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      clearTimeout(this.savedTimer);
    });
  }

  ngOnInit(): Promise<void> {
    return this.load();
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      const [settings, modules, profiles] = await Promise.all([this.settings.load(), this.access.listModules(), this.access.listProfiles()]);
      this.modules.set(modules);
      this.profiles.set(profiles);
      this.draft.accept(settings);
    } catch {
      this.loadFailed.set(true);
    }
  }

  protected async save(): Promise<void> {
    if (!(await this.draft.save())) {
      setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid]')?.focus());
      return;
    }
    clearTimeout(this.savedTimer);
    this.justSaved.set(true);
    this.zone.runOutsideAngular(() => (this.savedTimer = setTimeout(() => this.justSaved.set(false), SAVED_FOR_MS)));
  }

  protected open(id: string): void {
    const section = this.host.nativeElement.querySelector<HTMLElement>(`#${id}`);
    if (!section) return;
    this.reading.set(id);
    this.heldUntil = Date.now() + 900;
    section.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    section.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }

  /** Marks in the index the section that is being read. */
  private follow(): void {
    if (Date.now() < this.heldUntil) return;
    const passed = this.sections().filter(({ id }) => {
      const top = this.host.nativeElement.querySelector(`#${id}`)?.getBoundingClientRect().top;
      return top !== undefined && top < READING_LINE_PX;
    });
    this.reading.set(passed.at(-1)?.id ?? SECTIONS[0].id);
  }

  /** Somebody whose session has ended is not held back. */
  private mayLeave(): boolean {
    const n = this.draft.changed().length;
    if (!n || !this.auth.user()) return true;
    return confirm(`Leave without saving? You will lose ${n === 1 ? '1 change' : `${n} changes`}.`);
  }

  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.draft.changed().length) event.preventDefault();
  }
}
