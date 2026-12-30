import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucidePlus } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AccessModuleDef, AccessProfileSummary, User } from '../../core/models';
import { SkeletonComponent } from '../shared/skeleton.component';
import { AccessService } from './access.service';
import { countOf } from './access/access-model';
import { AskDialogComponent } from './access/ask-dialog.component';
import { CHOICE_STYLES, LEAD_STYLES } from './access/choice.styles';
import { PersonAccessComponent } from './access/person-access.component';
import { ProfileDrafts } from './access/profile-drafts';
import { ProfileEditorComponent } from './access/profile-editor.component';
import { ADMIN_STYLES } from './admin-ui';

/** Access: a profile is chosen from a row of cards and edited below, module by module; then the exceptions of one person.
 *  The whole of /admin needs admin:manage, so nothing here is guarded again. */
@Component({
  selector: 'app-access-tab',
  standalone: true,
  imports: [NgIcon, AskDialogComponent, PersonAccessComponent, ProfileEditorComponent, SkeletonComponent],
  providers: [provideIcons({ lucideCheck, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'leaving($event)' },
  template: `
    <div class="lead">
      <div>
        <h2>Profiles</h2>
        <p class="sub">Everyone has one profile. For each module, None hides it, View lets them read it, Edit lets them change it and Manage lets them do everything.</p>
      </div>
      <button type="button" class="btn new" (click)="addProfile()"><ng-icon name="lucidePlus" size="16" aria-hidden="true" />New profile</button>
    </div>
    @if (error()) {
      <p class="admin-error" role="alert">{{ error() }} <button type="button" class="btn btn-sm" (click)="reload()">Try again</button></p>
    } @else if (!loaded()) {
      <app-skeleton [count]="3" [height]="84" />
    }
    @if (loaded()) {
      <div class="choices" role="group" aria-label="Profiles">
        @for (p of profiles(); track p.id) {
          <button type="button" class="choice" [class.on]="p.id === selected()?.id" [attr.aria-pressed]="p.id === selected()?.id" (click)="chosen.set(p.id)">
            <strong>{{ p.name }}</strong>
            <span>{{ people(p) }}</span>
            @if (p.id === selected()?.id) {<ng-icon name="lucideCheck" size="18" aria-hidden="true" />}
            @if (unsaved().has(p.id)) {<span class="mark">Not saved</span>}
          </button>
        }
      </div>
      @if (selected(); as profile) {
        @for (p of [profile]; track p.id) {
          <app-profile-editor [profile]="p" [modules]="modules()" [users]="users()" (saved)="replace($event)" (added)="show($event)" (removed)="forget($event)" />
        }
      } @else {
        <section class="card panel"><div class="empty">
          <strong>No profiles yet</strong>
          <p>A profile decides what people can open and change. Create one, then give it to your teammates.</p>
          <button type="button" class="btn btn-primary" (click)="addProfile()">New profile</button>
        </div></section>
      }
      <app-person-access [modules]="modules()" [profiles]="profiles()" [users]="users()" (moved)="refresh()" (exceptionsChanged)="noteExceptions($event)" />
    }
    <app-ask-dialog #dialog />
  `,
  styles: [ADMIN_STYLES, CHOICE_STYLES, LEAD_STYLES, `.panel .empty { border-top: 0; } .admin-error { margin-inline: 0; }`],
})
export class AccessTabComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly access = inject(AccessService);
  private readonly drafts = inject(ProfileDrafts);
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');

  protected readonly modules = signal<AccessModuleDef[]>([]);
  protected readonly profiles = signal<AccessProfileSummary[]>([]);
  protected readonly users = signal<User[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  protected readonly chosen = signal<number | null>(null);
  protected readonly selected = computed<AccessProfileSummary | null>(() => this.profiles().find((p) => p.id === this.chosen()) ?? this.profiles().at(0) ?? null);
  protected readonly unsaved = computed(() => new Set(this.profiles().filter((p) => Object.keys(this.drafts.of(p)).length).map((p) => p.id)));

  ngOnInit(): void {
    void this.reload();
  }

  protected people(profile: AccessProfileSummary): string {
    return profile.user_count ? countOf(profile.user_count, 'person', 'people') : 'Nobody yet';
  }

  protected async reload(): Promise<void> {
    this.error.set('');
    try {
      const [modules] = await Promise.all([this.access.listModules(), this.read()]);
      this.modules.set(modules);
      this.loaded.set(true);
    } catch {
      this.error.set('Could not load the profiles.');
    }
  }

  /** What a change of somebody's profile touches: how many have each. */
  protected async refresh(): Promise<void> {
    await this.read().catch(() => undefined); // the change itself is saved and shown; the counts follow next time
  }

  private async read(): Promise<void> {
    const [profiles, users] = await Promise.all([this.access.listProfiles(), firstValueFrom(this.api.get<User[]>('/users'))]);
    this.profiles.set(profiles);
    this.users.set(users);
  }

  protected addProfile(): void {
    this.dialog().ask(
      { title: 'New profile', body: 'It starts with every module on None. To start from another profile, duplicate that one instead.', field: { label: 'Name' }, action: 'Create', failed: 'Could not create the profile.' },
      async (name) => this.show(await this.access.createProfile(name)),
    );
  }

  protected show(profile: AccessProfileSummary): void {
    this.profiles.update((all) => [...all, profile]);
    this.chosen.set(profile.id);
  }
  protected replace(profile: AccessProfileSummary): void {
    this.profiles.update((all) => all.map((p) => (p.id === profile.id ? profile : p)));
  }
  protected forget(id: number): void {
    this.profiles.update((all) => all.filter((p) => p.id !== id));
  }
  protected noteExceptions({ userId, any }: { userId: number; any: boolean }): void {
    this.users.update((all) => all.map((u) => (u.id === userId ? { ...u, has_overrides: any } : u)));
  }

  /** The browser asks before the page goes with changes that are not saved. */
  protected leaving(event: BeforeUnloadEvent): void {
    if (this.unsaved().size) event.preventDefault();
  }
}
