import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { provideIcons } from '@ng-icons/core';
import { lucideTrash2 } from '@ng-icons/lucide';
import { User } from '../../../core/models';
import { RowsDirective } from '../../../core/rows.directive';
import { ADMIN_STYLES } from '../admin-ui';
import { initialsOf } from './people-list';
import { PeopleStore } from './people.store';
import { MenuItem, RowMenuComponent } from './row-menu.component';

/** Who has registered and cannot sign in until somebody approves them. */
@Component({
  selector: 'app-pending-card',
  standalone: true,
  imports: [FormsModule, RowMenuComponent, RowsDirective],
  providers: [provideIcons({ lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel waiting">
      <header class="panel-head"><div>
        <h2>Waiting for approval</h2>
        <p class="sub">{{ store.pending().length === 1 ? 'One person has' : store.pending().length + ' people have' }} asked for an account. Choose a profile, then approve.</p>
      </div></header>
      <ul class="rows" appRows>
        @for (u of store.pending(); track u.id) {
          <li class="row">
            <span class="row-lead" aria-hidden="true">{{ initials(u.full_name) }}</span>
            <div class="row-main">
              <div class="row-name">{{ u.full_name }}</div>
              <div class="row-sub">{{ u.email }}</div>
              @if (u.title) {<div class="row-sub">{{ u.title }}</div>}
            </div>
            <div class="choose">
              <select class="input" [attr.aria-label]="'Job title of ' + u.full_name" [ngModel]="store.titleOf(u)" (ngModelChange)="store.setJobTitle(u, $event)">
                <option [ngValue]="null">No job title</option>
                @for (t of store.titles(); track t.id) {<option [ngValue]="t.id">{{ t.name }}</option>}
              </select>
              <select class="input profile" [attr.aria-label]="'Profile of ' + u.full_name" [ngModel]="profileFor(u)" (ngModelChange)="choose(u, $event)">
                @if (profileFor(u) === null) {<option [ngValue]="null">Choose a profile</option>}
                @for (p of store.profiles(); track p.id) {<option [ngValue]="p.id">{{ p.name }}</option>}
              </select>
              <button type="button" class="btn btn-primary" [attr.aria-label]="'Approve ' + u.full_name" (click)="store.approve(u, profileFor(u))">Approve</button>
            </div>
            <app-row-menu [label]="'More for ' + u.full_name" [items]="more" (picked)="store.remove(u)" />
          </li>
        }
      </ul>
    </section>
  `,
  styles: [ADMIN_STYLES, `
    .row-main { flex: 1 1 180px; }
    .choose { display: flex; gap: var(--s2); }
    .choose .input { width: 150px; }
    @media (max-width: 1100px) {
      .row { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto; }
      .choose { grid-column: 2 / -1; grid-row: 2; }
      .choose .input { flex: 1; width: 0; min-width: 0; }
    }
    @media (max-width: 720px) {
      .choose { grid-column: 1 / -1; flex-wrap: wrap; }
      .choose .input { flex-basis: 40%; }
      .choose .btn { flex: 1 0 100%; }
    }
  `],
})
export class PendingCardComponent {
  protected readonly store = inject(PeopleStore);
  protected readonly initials = initialsOf;
  protected readonly more: readonly MenuItem[] = [{ key: 'delete', label: 'Delete', icon: 'lucideTrash2', danger: true }];
  private readonly chosen = signal<Readonly<Record<number, number>>>({});

  /** The one chosen here, or else the one the settings give to new people. */
  protected profileFor(u: User): number | null {
    return this.chosen()[u.id] ?? this.store.settings()?.default_profile_id ?? null;
  }

  protected choose(u: User, profileId: number): void {
    this.chosen.update((all) => ({ ...all, [u.id]: profileId }));
  }
}
