import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { AccessLevel, AccessModuleDef, AccessProfileSummary, AccessScope, ModuleKey, User } from '../../../core/models';
import { AccessService } from '../access.service';
import { parseErrorDetail } from '../admin-error.util';
import { ADMIN_STYLES } from '../admin-ui';
import { Grants, LEVELS, ModuleView, countOf, groupModules, initialsOf, levelWord, scopeChoices, scopeWords, someNames, summary } from './access-model';
import { AskDialogComponent } from './ask-dialog.component';
import { GROUP_STYLES } from './group.styles';
import { InlineNameComponent } from './inline-name.component';
import { ModuleRowComponent } from './module-row.component';
import { MenuItem, MoreMenuComponent } from './more-menu.component';
import { ProfileDrafts } from './profile-drafts';

const FACES = 5;

/** One profile: its name, who has it, and what it gives for each module. Changes wait in the save bar and go to the
 *  server in one request, which takes all of them or none. */
@Component({
  selector: 'app-profile-editor',
  standalone: true,
  imports: [AskDialogComponent, InlineNameComponent, ModuleRowComponent, MoreMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel" #panel tabindex="-1" [attr.aria-label]="'Profile ' + profile().name">
      <header class="panel-head">
        <div>
          <app-inline-name [name]="profile().name" label="Profile name" (renamed)="rename($event)" />
          <p class="sub summary">{{ summary() }}</p>
        </div>
        <div class="panel-acts"><app-more-menu [label]="'More for ' + profile().name" [items]="acts" (picked)="act($event)" /></div>
      </header>
      @if (error()) {<p class="admin-error" role="alert">{{ error() }}</p>}
      <div class="holders">
        @if (holders().length) {
          <span class="faces" aria-hidden="true">@for (u of holders().slice(0, most); track u.id) {<span>{{ initials(u.full_name) }}</span>}</span>
          <span>{{ holderNames() }}</span>
        } @else {
          <span>Nobody has this profile. Give it to someone below.</span>
        }
      </div>

      @for (g of groups(); track g.title) {
        <h3>{{ g.title }}</h3>
        @for (m of g.modules; track m.key) {
          <app-module-row class="grant-row" [module]="m" [levels]="levels" [level]="level(m.key)" [scopes]="level(m.key) !== 'hidden' && m.scoped ? choices(m) : []" [scope]="scope(m.key) ?? ''"
            [marked]="!!changes()[m.key]" [shut]="level(m.key) === 'hidden'" [disabled]="saving()" (levelPicked)="setLevel(m, $event)" (scopePicked)="setScope(m, $event)">
            @if (changes()[m.key]) {<span class="was">{{ was(m) }}</span>}
          </app-module-row>
        }
      }

      @if (changed().length) {
        <div class="savebar" role="region" aria-label="Changes not saved">
          <div class="says">
            <strong>{{ countWords() }}</strong>
            <span>{{ changedNames() }}</span>
            @if (saveError()) {<span class="refused" role="alert">{{ saveError() }}</span>}
          </div>
          <div class="bar-acts">
            <button type="button" class="btn discard" [disabled]="saving()" (click)="discard()">Discard</button>
            <button type="button" class="btn btn-primary save" [disabled]="saving()" (click)="save()">{{ saving() ? 'Saving' : 'Save' }}</button>
          </div>
        </div>
      }
      <span class="sr" role="status">{{ told() }}</span>
    </section>
    <app-ask-dialog #dialog />
  `,
  styles: [
    ADMIN_STYLES,
    GROUP_STYLES,
    `
    section:focus { outline: none; }
    .panel-head { flex-wrap: nowrap; padding-bottom: var(--s2); }
    .summary { margin-top: 0; color: var(--ink-2); font-size: 15px; }
    .holders { display: flex; align-items: center; gap: var(--s2); padding: 0 var(--s4) var(--s4); color: var(--ink-3); font-size: 14px; line-height: 1.4; }
    .faces { flex: none; display: flex; gap: 3px; }
    .faces span { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--raise); color: var(--ink-2); font-size: 11px; font-weight: 600; }
    .was { display: inline-block; margin-top: 3px; color: var(--duty); font-size: 14px; font-weight: 600; }
    .says { display: grid; min-width: 0; color: var(--ink-3); font-size: 14px; line-height: 1.4; }
    .says strong { color: var(--ink); font-size: 15px; font-weight: 600; }
    .refused { color: var(--danger); }
    .bar-acts { flex: none; display: flex; gap: var(--s2); }
    @media (max-width: 720px) {
      .holders { padding: 0 var(--s3) var(--s3); }
      .savebar { bottom: var(--s2); flex-wrap: wrap; margin: var(--s3) var(--s2); padding: var(--s3); }
      .bar-acts { width: 100%; }
      .bar-acts .btn { flex: 1; min-height: 44px; }
    }
    `,
  ],
})
export class ProfileEditorComponent {
  private readonly access = inject(AccessService);
  private readonly drafts = inject(ProfileDrafts);

  readonly profile = input.required<AccessProfileSummary>();
  readonly modules = input.required<readonly AccessModuleDef[]>();
  readonly users = input.required<readonly User[]>();
  /** The profile as the server has it now. */
  readonly saved = output<AccessProfileSummary>();
  /** A copy of this one, to be shown next. */
  readonly added = output<AccessProfileSummary>();
  readonly removed = output<number>();

  protected readonly levels = LEVELS;
  protected readonly choices = scopeChoices;
  protected readonly initials = initialsOf;
  protected readonly most = FACES;
  protected readonly acts: readonly MenuItem[] = [
    { key: 'copy', label: 'Duplicate' },
    { key: 'delete', label: 'Delete profile', danger: true },
  ];
  protected readonly error = signal('');
  protected readonly saveError = signal('');
  protected readonly saving = signal(false);
  protected readonly told = signal('');
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  protected readonly groups = computed(() => groupModules(this.modules()));
  protected readonly changes = computed<Grants>(() => this.drafts.of(this.profile()));
  private readonly grants = computed<Grants>(() => ({ ...this.profile().grants, ...this.changes() }));
  protected readonly summary = computed(() => summary(this.grants(), this.modules()));
  protected readonly holders = computed(() => this.users().filter((u) => u.profile_id === this.profile().id));
  protected readonly holderNames = computed(() => `${someNames(this.holders().map((u) => u.full_name))} ${this.holders().length === 1 ? 'has' : 'have'} this profile.`);
  protected readonly changed = computed(() => this.groups().flatMap((g) => g.modules).filter((m) => this.changes()[m.key]));
  protected readonly changedNames = computed(() => someNames(this.changed().map((m) => m.name)));
  protected readonly countWords = computed(() => {
    const people = this.profile().user_count;
    return `${countOf(this.changed().length, 'change')} not saved${people ? `, for ${countOf(people, 'person', 'people')}` : ''}`;
  });

  protected level(key: ModuleKey): AccessLevel {
    return this.grants()[key]?.level ?? 'hidden';
  }
  protected scope(key: ModuleKey): AccessScope | null {
    return this.grants()[key]?.scope ?? null;
  }

  protected setLevel(module: ModuleView, level: string): void {
    this.change(module, { level: level as AccessLevel, scope: module.scoped ? this.scope(module.key) : null });
  }
  protected setScope(module: ModuleView, scope: string): void {
    this.change(module, { level: this.level(module.key), scope: scope as AccessScope });
  }
  private change(module: ModuleView, grant: { level: AccessLevel; scope: AccessScope | null }): void {
    this.saveError.set('');
    this.told.set('');
    this.drafts.set(this.profile(), module.key, grant);
  }

  /** "Was Edit", "Was everyone's tasks", or both. */
  protected was(module: ModuleView): string {
    const before = this.profile().grants[module.key];
    const now = this.grants()[module.key];
    const parts = [before.level !== now?.level ? levelWord(before.level) : '', before.scope && before.scope !== now?.scope ? scopeWords(before.scope, module).toLowerCase() : ''];
    return `Was ${parts.filter(Boolean).join(', ')}`;
  }

  protected discard(): void {
    this.drafts.drop(this.profile().id);
    this.saveError.set('');
    this.panel().nativeElement.focus({ preventScroll: true });
  }

  protected async save(): Promise<void> {
    const profile = this.profile();
    if (this.saving()) return;
    this.saving.set(true);
    this.saveError.set('');
    try {
      const updated = await this.access.updateProfile(profile.id, { grants: { ...this.changes() } as Record<string, NonNullable<Grants[ModuleKey]>> });
      this.drafts.drop(profile.id);
      this.saved.emit(updated);
      this.told.set(`${updated.name} is saved.`);
      this.panel().nativeElement.focus({ preventScroll: true });
    } catch (err: unknown) {
      this.saveError.set(parseErrorDetail(err) ?? 'Could not save. Nothing was changed.');
    } finally {
      this.saving.set(false);
    }
  }

  protected async rename(name: string): Promise<void> {
    const profile = this.profile();
    this.error.set('');
    try {
      this.saved.emit(await this.access.updateProfile(profile.id, { name }));
    } catch (err: unknown) {
      this.error.set(parseErrorDetail(err) ?? `Could not rename ${profile.name}.`);
    }
  }

  protected act(key: string): void {
    const profile = this.profile();
    if (key === 'copy') {
      this.dialog().ask(
        {
          title: `Duplicate ${profile.name}`,
          body: this.changed().length ? 'The copy starts with what is saved, without the changes you have not saved.' : 'The copy starts with the same access and nobody in it.',
          field: { label: 'Name of the copy', value: `${profile.name} copy`.slice(0, 60) },
          action: 'Duplicate',
          failed: 'Could not duplicate the profile.',
        },
        async (name) => this.added.emit(await this.access.createProfile(name, profile.id)),
      );
      return;
    }
    this.dialog().ask(
      { title: `Delete ${profile.name}?`, body: 'This cannot be undone.', action: 'Delete', danger: true, failed: `Could not delete ${profile.name}.` },
      async () => {
        await this.access.deleteProfile(profile.id);
        this.drafts.drop(profile.id);
        this.removed.emit(profile.id);
      },
    );
  }
}
