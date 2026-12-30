import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { AuthService } from '../../core/auth.service';
import { AccessModuleDef, AppSettings, ModuleKey } from '../../core/models';
import { NAV_ICONS, NAV_ITEMS } from '../../layout/nav-items';
import { parseErrorDetail } from './admin-error.util';
import { ADMIN_STYLES } from './admin-ui';
import { SECTION_STYLES } from './settings-styles';
import { SettingsService } from './settings.service';

/** The server refuses to switch these off (app.access.ALWAYS_ON). */
const ALWAYS_ON: ReadonlySet<ModuleKey> = new Set<ModuleKey>(['home', 'admin']);

const ABOUT: Partial<Record<string, string>> = {
  tickets: 'What came in and how it went: the weekly brief, trends, reports and slides.',
  ask: 'Answers to IT questions, from your own help articles.',
  tasks: "Your team's work, as a board, a timeline and a table.",
  workload: 'How much each person has on, and who has room.',
  inventory: 'Devices, stock, keys and loans, and where each one is.',
  stocktake: 'Counting what is in a store and finding what is missing.',
  huddles: 'Team meetings: slides, updates and what was agreed.',
  leave: 'Who is away and when.',
  requests: 'What people ask for on the request form, for you to turn into tasks.',
};

/** A module that says nothing of itself here: where it is in the menu. */
const placeOf = (key: string): string => {
  const group = NAV_ITEMS.find((item) => item.module === key)?.group;
  return group ? `In the menu under ${group}.` : 'In the menu.';
};

/** Which modules are switched on for everyone: in Admin's Settings and in setup. A switch saves when it changes. */
@Component({
  selector: 'app-modules-card',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons(NAV_ICONS)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head">
        <div><h2 tabindex="-1">Modules</h2><p class="sub">Switch a module off and it disappears for everyone, including you. Its data is kept. Each switch takes effect at once.</p></div>
        <span class="count">{{ onCount() }} of {{ switchable().length }} on</span>
      </header>
      @if (error()) {
        <div class="admin-error" role="alert">{{ error() }}</div>
      }
      <ul class="rows">
        @for (m of rows(); track m.key) {
          <li>
            <div class="row" [class.off]="!isOn(m.key)">
              <span class="row-lead" aria-hidden="true"><ng-icon [name]="m.icon" size="18" /></span>
              <div class="row-main">
                <label class="row-name module-chk" [attr.data-module]="m.key" [attr.for]="'module-' + m.key">{{ m.name }}</label>
                <p class="row-sub" [id]="'about-' + m.key">{{ m.about }}</p>
              </div>
              <input
                type="checkbox"
                role="switch"
                class="sw"
                [id]="'module-' + m.key"
                [attr.aria-describedby]="'about-' + m.key"
                [checked]="isOn(m.key)"
                [disabled]="saving()"
                (change)="setOn(m.key, $any($event.target).checked)"
              />
            </div>
          </li>
        }
      </ul>
    </section>
  `,
  styles: [
    ADMIN_STYLES,
    SECTION_STYLES,
    `
      .count { color: var(--ink-3); font-size: 14px; line-height: 1.6; font-variant-numeric: tabular-nums; }
      .row { position: relative; }
      .row-name { display: block; cursor: pointer; }
      /* the whole row works the switch */
      .row-name::after { content: ''; position: absolute; inset: 0; }
      .row-sub { margin: 0; }
      li:last-child .row { border-bottom: 0; }
      .row-lead { transition: background-color var(--dur-1), color var(--dur-1); }
      .off .row-lead { background: var(--line-soft); color: var(--ink-3); }
      .off .row-name { color: var(--ink-2); }
      @media (hover: hover) { .row:hover { background: var(--line-soft); } }
    `,
  ],
})
export class ModulesCardComponent {
  private readonly svc = inject(SettingsService);
  private readonly auth = inject(AuthService);

  /** Set here too once saved, so that the next save in the queue starts from it. */
  readonly settings = model.required<AppSettings>();
  readonly modules = input.required<AccessModuleDef[]>();

  protected readonly switchable = computed(() => this.modules().filter((m) => !ALWAYS_ON.has(m.key)));
  protected readonly rows = computed(() =>
    this.switchable().map(({ key, label }) => ({
      key,
      name: label.replace(/ \(.*\)$/, ''), // 'Tasks (Board, Timeline, Table)': the sentence says that
      about: ABOUT[key] ?? placeOf(key),
      icon: NAV_ITEMS.find((item) => item.module === key)?.icon ?? 'lucideHouse',
    })));
  protected readonly onCount = computed(() => this.switchable().filter((m) => this.isOn(m.key)).length);
  protected readonly error = signal('');
  /** True while a save is in flight: the switches wait for it. */
  protected readonly saving = signal(false);
  /** Saves run one after another, each reading `settings()` only when it is its turn, so that two
   * rapid changes never both start from the same list. */
  private queue: Promise<void> = Promise.resolve();

  protected isOn(key: ModuleKey): boolean {
    return !this.settings().modules_off.includes(key);
  }

  protected setOn(key: ModuleKey, on: boolean): Promise<void> {
    this.queue = this.queue.then(() => this.save(key, on));
    return this.queue;
  }

  private async save(key: ModuleKey, on: boolean): Promise<void> {
    const others = this.settings().modules_off.filter((k) => k !== key);
    this.saving.set(true);
    this.error.set('');
    try {
      this.settings.set(await this.svc.patch({ modules_off: on ? others : [...others, key] }));
      // It is switched off for this administrator too: re-read their access so the nav follows.
      void this.auth.refresh();
    } catch (err: unknown) {
      this.error.set(parseErrorDetail(err) ?? 'Could not save the setting.');
    } finally {
      this.saving.set(false);
    }
  }
}
