import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideUserCheck } from '@ng-icons/lucide';
import { AuthService } from '../../../core/auth.service';
import { AccessLevel, AccessModuleDef, AccessProfileSummary, AccessScope, ModuleKey, OverrideField, User, UserAccess } from '../../../core/models';
import { AccessService } from '../access.service';
import { parseErrorDetail } from '../admin-error.util';
import { ADMIN_STYLES } from '../admin-ui';
import { Choice, LEVELS, ModuleView, groupModules, initialsOf, levelWord, scopeChoices, scopeWords, someNames, summary, withOverrides } from './access-model';
import { AskDialogComponent } from './ask-dialog.component';
import { GROUP_STYLES } from './group.styles';
import { ModuleRowComponent } from './module-row.component';
import { MoreMenuComponent } from './more-menu.component';

/** What was picked and is on its way to the server; '' is "as the profile". */
interface Pending {
  readonly level: AccessLevel | '';
  readonly scope: AccessScope | '';
}
const PERSON_LEVELS: readonly Choice[] = [{ value: '', label: 'Profile' }, ...LEVELS];

/** One person: which profile they have, and where they get more or less than it gives. Every change is saved at once. */
@Component({
  selector: 'app-person-access',
  standalone: true,
  imports: [NgIcon, AskDialogComponent, ModuleRowComponent, MoreMenuComponent],
  providers: [provideIcons({ lucideChevronRight, lucideUserCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel" aria-labelledby="exceptions-title">
      <header class="panel-head">
        <div>
          <h2 id="exceptions-title">Exceptions for one person</h2>
          <p class="sub">Give one person more or less access than their profile does. Each change is saved at once and affects only them.</p>
        </div>
      </header>
      <div class="bar">
        <label class="pair"><span>Person</span>
          <select class="input person-pick" (change)="selectUser($any($event.target).value)">
            <option value="" [selected]="userId() === null">Choose a person</option>
            @for (u of users(); track u.id) {<option [value]="u.id" [selected]="u.id === userId()">{{ u.full_name }}</option>}
          </select>
        </label>
        @if (user() && access(); as a) {
          <label class="pair"><span>Profile</span>
            <select class="input profile-sel" [disabled]="profileSaving()" (change)="setProfile($any($event.target).value)">
              @if (a.profile_id === null) {<option value="" [selected]="profileValue() === ''">No profile</option>}
              @for (p of profiles(); track p.id) {<option [value]="p.id" [selected]="profileValue() === '' + p.id">{{ p.name }}</option>}
            </select>
          </label>
        }
      </div>
      @if (error()) {<p class="admin-error" role="alert">{{ error() }}</p>}

      @if (user(); as u) {
        @if (access()) {
          <div class="person">
            <div class="says">
              <p>{{ summary() }}</p>
              <p class="count">{{ differs() }}</p>
            </div>
            <div class="panel-acts">
              <button type="button" class="btn view-as-btn" [disabled]="!canViewAs(u)" [title]="canViewAs(u) ? 'See the app as they do. You can look, but not change anything.' : 'You can only view as other people who are active'" (click)="viewAs(u)">View as {{ u.full_name }}</button>
              <app-more-menu [label]="'More for ' + u.full_name" [items]="[{ key: 'reset', label: 'Remove every exception', danger: true, disabled: !exceptions().length }]" (picked)="askReset(u)" />
            </div>
          </div>
          @for (g of shown(); track g.title) {
            <h3>{{ g.title }}</h3>
            @for (m of g.modules; track m.key) {
              <app-module-row class="override-row" [class.overridden]="isException(m.key)" [module]="m" [levels]="levels" [level]="level(m.key)" [scopes]="opens(m) ? scopes(m) : []" [scope]="scope(m.key)"
                [marked]="isException(m.key)" [shut]="grants()[m.key]?.level === 'hidden'" (levelPicked)="setLevel(m.key, $event)" (scopePicked)="setScope(m.key, $event)">
                <span class="gives" [class.other]="isException(m.key)">{{ compared(m) }}</span>
              </app-module-row>
            }
          }
          <div class="more">
            <button type="button" class="btn all" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show only the exceptions' : exceptions().length ? 'Show all modules' : 'Add an exception' }}</button>
          </div>
        }
      } @else if (withExceptions().length) {
        <ul class="rows">
          @for (u of withExceptions(); track u.id) {
            <li><button type="button" class="open" (click)="selectUser('' + u.id)">
              <span class="row-lead" aria-hidden="true">{{ initials(u.full_name) }}</span>
              <span class="row-main"><span class="row-name">{{ u.full_name }}</span><span class="row-sub">{{ profileName(u) }}, with exceptions</span></span>
              <ng-icon name="lucideChevronRight" size="18" aria-hidden="true" />
            </button></li>
          }
        </ul>
      } @else {
        <div class="empty">
          <ng-icon name="lucideUserCheck" size="26" aria-hidden="true" />
          <strong>Nobody has an exception</strong>
          <p>Everyone gets exactly what their profile gives. Choose a person above to change that for them alone.</p>
        </div>
      }
    </section>
    <app-ask-dialog #dialog />
  `,
  styles: [
    ADMIN_STYLES,
    GROUP_STYLES,
    `
    .bar { gap: var(--s3); }
    .pair { display: grid; gap: 4px; flex: 0 1 280px; min-width: 0; color: var(--ink-2); font-size: 14px; }
    .bar .pair .input { width: 100%; height: 40px; }
    .person { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); flex-wrap: wrap; padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); }
    .says { flex: 1 1 300px; min-width: 0; }
    .says p { margin: 0; color: var(--ink); font-size: 15px; line-height: 1.45; }
    .says .count { color: var(--ink-3); font-size: 14px; }
    .gives { display: block; margin-top: 3px; color: var(--ink-2); font-size: 14px; line-height: 1.4; }
    .gives.other { color: var(--duty); font-weight: 600; }
    .more { padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); }
    .rows li + li { border-top: 1px solid var(--line-soft); }
    .open { display: flex; align-items: center; gap: var(--s3); width: 100%; min-height: 64px; padding: var(--s2) var(--s4); border: 0; background: none; color: var(--ink-3); font: inherit; text-align: left; cursor: pointer; }
    .open .row-name, .open .row-sub { display: block; }
    .open:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    @media (hover: hover) { .open:hover { background: var(--line-soft); } }
    @media (max-width: 720px) {
      .pair { flex: 1 1 100%; }
      .person, .more, .open { padding-inline: var(--s3); }
      .person .panel-acts { width: 100%; flex-wrap: nowrap; }
      .view-as-btn, .all { flex: 1; min-height: 44px; }
      .more { display: flex; }
      .bar .pair .input { height: 44px; font-size: 16px; }
    }
    `,
  ],
})
export class PersonAccessComponent {
  private readonly service = inject(AccessService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly modules = input.required<readonly AccessModuleDef[]>();
  readonly profiles = input.required<readonly AccessProfileSummary[]>();
  readonly users = input.required<readonly User[]>();
  /** Somebody got another profile: the counts of both have changed. */
  readonly moved = output<void>();
  readonly exceptionsChanged = output<{ userId: number; any: boolean }>();

  protected readonly levels = PERSON_LEVELS;
  protected readonly initials = initialsOf;
  protected readonly userId = signal<number | null>(null);
  protected readonly access = signal<UserAccess | null>(null);
  protected readonly error = signal('');
  /** Every module, not only those that differ. */
  protected readonly all = signal(false);
  protected readonly profileSaving = signal(false);
  private readonly pendingProfile = signal<string | null>(null);
  private readonly pending = signal<Partial<Record<ModuleKey, Pending>>>({});
  /** Saves go one after another: each sends every exception, so two at once would undo each other. */
  private queue: Promise<void> = Promise.resolve();
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');

  protected readonly user = computed(() => this.users().find((u) => u.id === this.userId()) ?? null);
  protected readonly withExceptions = computed(() => this.users().filter((u) => u.has_overrides));
  protected readonly profileValue = computed(() => this.pendingProfile() ?? String(this.access()?.profile_id ?? ''));
  private readonly profile = computed(() => this.profiles().find((p) => p.id === this.access()?.profile_id) ?? null);
  /** The exceptions with what is on its way. */
  private readonly overrides = computed(() => {
    const out: Partial<Record<ModuleKey, OverrideField>> = { ...this.access()?.overrides };
    for (const [key, p] of Object.entries(this.pending()) as [ModuleKey, Pending][]) out[key] = { level: p.level || null, scope: p.scope || null };
    return out;
  });
  protected readonly grants = computed(() => withOverrides(this.profile(), this.overrides()));
  protected readonly summary = computed(() => summary(this.grants(), this.modules()));
  private readonly groups = computed(() => groupModules(this.modules()));
  protected readonly exceptions = computed(() => this.groups().flatMap((g) => g.modules).filter((m) => this.isException(m.key)));
  protected readonly shown = computed(() =>
    this.all() ? this.groups() : this.groups().map((g) => ({ ...g, modules: g.modules.filter((m) => this.isException(m.key)) })).filter((g) => g.modules.length),
  );
  protected readonly differs = computed(() => {
    const profile = this.profile()?.name ?? 'the profile';
    const names = this.exceptions().map((m) => m.name);
    return names.length ? `Differs from ${profile} in ${someNames(names)}.` : `Exactly what ${profile} gives.`;
  });

  protected profileName(user: User): string {
    return this.profiles().find((p) => p.id === user.profile_id)?.name ?? 'No profile';
  }
  protected isException(key: ModuleKey): boolean {
    const field = this.overrides()[key];
    return !!field && (field.level !== null || field.scope !== null);
  }
  protected level(key: ModuleKey): AccessLevel | '' {
    return this.overrides()[key]?.level ?? '';
  }
  protected scope(key: ModuleKey): AccessScope | '' {
    return this.overrides()[key]?.scope ?? '';
  }
  /** A scope means something only for a module that opens; one that was set stays in sight. */
  protected opens(module: ModuleView): boolean {
    return module.scoped && (this.grants()[module.key]?.level !== 'hidden' || this.scope(module.key) !== '');
  }
  protected scopes(module: ModuleView): Choice[] {
    const own = this.profile()?.grants[module.key]?.scope;
    return [{ value: '', label: own ? `As the profile: ${scopeWords(own, module).toLowerCase()}` : 'As the profile' }, ...scopeChoices(module)];
  }
  /** "The profile gives Edit", and for whose work when that is what differs. */
  protected compared(module: ModuleView): string {
    const given = this.profile()?.grants[module.key];
    if (!given) return 'The profile gives None';
    const whose = this.scope(module.key) && given.scope ? `, ${scopeWords(given.scope, module).toLowerCase()}` : '';
    return `The profile gives ${levelWord(given.level)}${whose}`;
  }

  protected async selectUser(raw: string): Promise<void> {
    const id = raw === '' ? null : Number(raw);
    this.userId.set(id);
    this.access.set(null);
    this.pending.set({});
    this.pendingProfile.set(null);
    this.profileSaving.set(false);
    this.all.set(false);
    this.error.set('');
    if (id === null) return;
    try {
      const access = await this.service.getUserAccess(id);
      // someone else may have been chosen meanwhile, and a late answer must not show under the wrong name
      if (this.userId() === id) this.access.set(access);
    } catch {
      if (this.userId() === id) this.error.set('Could not load what this person can open. Choose them again.');
    }
  }

  protected async setProfile(raw: string): Promise<void> {
    const user = this.user();
    if (!user || !raw) return;
    this.error.set('');
    this.pendingProfile.set(raw);
    this.profileSaving.set(true);
    try {
      const updated = await this.service.setUserProfile(user.id, Number(raw));
      if (this.userId() === user.id) this.access.set(updated);
      this.moved.emit();
    } catch (err: unknown) {
      if (this.userId() === user.id) this.error.set(parseErrorDetail(err) ?? `Could not change the profile of ${user.full_name}.`);
    } finally {
      if (this.userId() === user.id) {
        this.pendingProfile.set(null);
        this.profileSaving.set(false);
      }
    }
  }

  protected setLevel(key: ModuleKey, raw: string): void {
    this.change(key, { level: raw as Pending['level'], scope: this.scope(key) });
  }
  protected setScope(key: ModuleKey, raw: string): void {
    this.change(key, { level: this.level(key), scope: raw as Pending['scope'] });
  }

  private change(key: ModuleKey, next: Pending): void {
    const userId = this.userId();
    if (userId === null) return;
    this.pending.update((all) => ({ ...all, [key]: next }));
    this.queue = this.queue.then(() => this.saveException(userId, key, next));
  }

  /** Reads the other exceptions only when its turn has come, after what was saved before it. */
  private async saveException(userId: number, key: ModuleKey, next: Pending): Promise<void> {
    const held = this.access();
    if (this.userId() !== userId || this.pending()[key] !== next || !held) return;
    const { [key]: _old, ...others } = held.overrides;
    const overrides = next.level || next.scope ? { ...others, [key]: { level: next.level || null, scope: next.scope || null } } : others;
    this.error.set('');
    try {
      const updated = await this.service.setUserOverrides(userId, overrides);
      this.keep(userId, updated);
    } catch (err: unknown) {
      if (this.userId() === userId) this.error.set(parseErrorDetail(err) ?? 'Could not save the exception.');
    } finally {
      // a later choice for the same module stays; otherwise what the server has shows again
      this.pending.update((all) => {
        if (all[key] !== next) return all;
        const { [key]: _done, ...rest } = all;
        return rest;
      });
    }
  }

  private keep(userId: number, updated: UserAccess): void {
    if (this.userId() === userId) this.access.set(updated);
    this.exceptionsChanged.emit({ userId, any: Object.keys(updated.overrides).length > 0 });
  }

  protected askReset(user: User): void {
    this.dialog().ask(
      { title: `Remove every exception of ${user.full_name}?`, body: 'They go back to exactly what their profile gives.', action: 'Remove', danger: true, failed: `Could not remove the exceptions of ${user.full_name}.` },
      () => {
        const reset = this.queue.then(async () => this.keep(user.id, await this.service.resetToProfile(user.id)));
        this.queue = reset.catch(() => undefined);
        return reset;
      },
    );
  }

  protected canViewAs(user: User): boolean {
    return user.id !== this.auth.user()?.id && user.status === 'active';
  }

  protected async viewAs(user: User): Promise<void> {
    if (!this.canViewAs(user)) return;
    try {
      await this.auth.startViewAs(user.id);
      await this.router.navigate(['/dashboard']);
    } catch {
      this.error.set(`Could not start viewing as ${user.full_name}.`);
    }
  }
}
