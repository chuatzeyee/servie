import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { User } from '../../../core/models';
import { OrgProfileService } from '../../../core/org-profile.service';
import { DrawerComponent } from '../../tickets/ui/drawer.component';
import { positionLabel } from './people-list';
import { PeopleStore, PersonChanges } from './people.store';

interface Draft {
  readonly full_name: string;
  readonly title: string;
  readonly job_title_id: number | null;
  readonly profile_id: number | null;
}

const draftOf = (u: User): Draft =>
  ({ full_name: u.full_name, title: u.title, job_title_id: u.job_title_id ?? null, profile_id: u.profile_id ?? null });

/** One person: everything about them that can be edited. At the side on a desk, a sheet on a phone. */
@Component({
  selector: 'app-person-panel',
  standalone: true,
  imports: [DrawerComponent, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tk-drawer [open]="open()" [title]="user()?.full_name ?? ''" [width]="460" (closed)="close()">
      @if (user(); as u) {
        <form id="person-form" (ngSubmit)="save()" novalidate>
          <p class="mail">{{ u.email }}</p>
          <div class="f">
            <label for="person-name">Name</label>
            <input id="person-name" class="input" name="full_name" maxlength="120" autocomplete="off" [ngModel]="draft().full_name" (ngModelChange)="set({ full_name: $event })" />
          </div>
          <div class="f">
            <label for="person-title">{{ org.profile().title_label }}</label>
            <input id="person-title" class="input" name="title" maxlength="120" autocomplete="off" [ngModel]="draft().title" (ngModelChange)="set({ title: $event })" />
          </div>
          <div class="f">
            <label for="person-job">Job title</label>
            <select id="person-job" class="input" name="job" [ngModel]="draft().job_title_id" (ngModelChange)="set({ job_title_id: $event })">
              <option [ngValue]="null">No job title</option>
              @for (t of store.titles(); track t.id) {<option [ngValue]="t.id">{{ t.name }}</option>}
            </select>
          </div>
          @if (u.status === 'active') {
            <div class="f">
              <label for="person-profile">Profile</label>
              <select id="person-profile" class="input" name="profile" aria-describedby="person-profile-help" [disabled]="store.isMe(u)"
                [ngModel]="draft().profile_id" (ngModelChange)="set({ profile_id: $event })">
                @if (draft().profile_id === null) {<option [ngValue]="null">No profile</option>}
                @for (p of store.profiles(); track p.id) {<option [ngValue]="p.id">{{ p.name }}</option>}
              </select>
              <p class="help" id="person-profile-help">
                @if (store.isMe(u)) {You cannot change your own profile.}
                @else if (u.has_overrides) {Some modules are set for this person alone. <a routerLink="/admin" [queryParams]="{ tab: 'access' }">See Access</a>}
                @else {Decides what this person may open and change.}
              </p>
            </div>
          }
          <div class="f">
            <span class="l">In the teams</span>
            @for (p of u.positions ?? []; track $index) {<span class="place">{{ label(p) }}</span>}
            @empty {<p class="help">In no team yet. <a routerLink="/admin" [queryParams]="{ tab: 'teams' }">Arrange the teams</a></p>}
          </div>
          @if (error()) {<p class="wrong" role="alert">{{ error() }}</p>}
        </form>
      }
      <div drawer-footer class="acts">
        <button type="submit" form="person-form" class="btn btn-primary" [disabled]="busy() || !dirty()">{{ busy() ? 'Saving' : 'Save' }}</button>
        <button type="button" class="btn btn-ghost" (click)="close()">Cancel</button>
      </div>
    </tk-drawer>
  `,
  styles: `
    form { display: grid; gap: var(--s4); }
    .mail { margin: 0; color: var(--ink-3); font-size: 14.5px; overflow-wrap: anywhere; }
    .f { display: grid; gap: 6px; }
    label, .l { color: var(--ink); font-size: 14.5px; font-weight: 550; }
    .input { height: 44px; padding-block: 0; }
    .input:disabled { opacity: 0.65; }
    .help { margin: 0; color: var(--ink-3); font-size: 14px; line-height: 1.45; }
    .place { color: var(--ink-2); font-size: 15px; line-height: 1.4; }
    .wrong { margin: 0; padding: var(--s2) var(--s3); border-radius: var(--r2); background: var(--danger-tint); color: var(--danger); font-size: 14.5px; }
    .acts { display: flex; gap: var(--s2); }
    .acts .btn { min-width: 96px; }
  `,
})
export class PersonPanelComponent {
  protected readonly store = inject(PeopleStore);
  protected readonly org = inject(OrgProfileService);
  readonly user = input.required<User | null>();
  readonly open = input.required<boolean>();
  readonly closed = output<void>();

  protected readonly draft = signal<Draft>({ full_name: '', title: '', job_title_id: null, profile_id: null });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly dirty = computed(() => {
    const user = this.user();
    if (!user) return false;
    const was = draftOf(user);
    const now = this.draft();
    return (Object.keys(was) as (keyof Draft)[]).some((key) => was[key] !== now[key]);
  });

  constructor() {
    effect(() => {
      const user = this.user();
      if (!this.open() || !user) return;
      untracked(() => {
        this.draft.set(draftOf(user));
        this.error.set('');
      });
    }, { allowSignalWrites: true });
  }

  protected label(p: Parameters<typeof positionLabel>[0]): string {
    return positionLabel(p, this.org.words().lead_label);
  }

  protected set(changes: Partial<Draft>): void {
    this.draft.update((draft) => ({ ...draft, ...changes }));
    this.error.set('');
  }

  protected close(): void {
    if (this.busy()) return;
    if (this.dirty() && !confirm('Close without saving the changes?')) return;
    this.closed.emit();
  }

  protected async save(): Promise<void> {
    const user = this.user();
    if (!user || this.busy() || !this.dirty()) return;
    const { full_name, title, job_title_id, profile_id } = this.draft();
    const name = full_name.trim();
    if (!name) return this.error.set('Give a name.');
    const changes: PersonChanges = {
      ...(name !== user.full_name && { full_name: name }),
      ...(title.trim() !== user.title && { title: title.trim() }),
      ...(job_title_id !== (user.job_title_id ?? null) && { job_title_id }),
    };
    this.busy.set(true);
    const wrong = await this.store.save(user, changes, profile_id);
    this.busy.set(false);
    if (wrong) this.error.set(wrong);
    else this.closed.emit();
  }
}
