import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleCheck, lucideEye, lucideKeyRound, lucideListFilter, lucidePencil, lucideSearch, lucideSquareCheck, lucideTrash2, lucideUserPlus, lucideUserX, lucideX,
} from '@ng-icons/lucide';
import { CountUpDirective } from '../../../core/count-up.directive';
import { HOSTED } from '../../../core/edition';
import { User } from '../../../core/models';
import { ADMIN_STYLES } from '../admin-ui';
import { DIRECTORY_STYLES } from './directory.styles';
import { NO_FILTER, PeopleFilter, figuresOf, filtersOn, initialsOf, peopleFor, placeOf } from './people-list';
import { PeopleStore } from './people.store';
import { MenuItem, RowMenuComponent } from './row-menu.component';

const EDIT: MenuItem = { key: 'edit', label: 'Edit details', icon: 'lucidePencil' };
const DELETE: MenuItem = { key: 'delete', label: 'Delete', icon: 'lucideTrash2', danger: true };
const ACTIVE: readonly MenuItem[] = [
  EDIT,
  { key: 'select', label: 'Select', icon: 'lucideSquareCheck' },
  { key: 'view', label: 'View as this person', icon: 'lucideEye' },
  // Servie has no passwords
  ...(HOSTED ? [] : [{ key: 'password', label: 'Reset password', icon: 'lucideKeyRound' }]),
  { key: 'deactivate', label: 'Deactivate', icon: 'lucideUserX' },
  DELETE,
];
const DEACTIVATED: readonly MenuItem[] = [EDIT, { key: 'reactivate', label: 'Re-activate', icon: 'lucideCircleCheck' }, DELETE];
const MINE: readonly MenuItem[] = [EDIT];

/** Everybody who has an account: figures, search and filters, and a row for each person. */
@Component({
  selector: 'app-directory',
  standalone: true,
  imports: [CountUpDirective, FormsModule, NgIcon, RowMenuComponent],
  providers: [provideIcons({
    lucideCircleCheck, lucideEye, lucideKeyRound, lucideListFilter, lucidePencil, lucideSearch, lucideSquareCheck, lucideTrash2, lucideUserPlus, lucideUserX, lucideX,
  })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './directory.component.html',
  styles: [ADMIN_STYLES, DIRECTORY_STYLES],
})
export class DirectoryComponent {
  protected readonly store = inject(PeopleStore);
  /** Off while the form to add people already stands on the page. */
  readonly canAdd = input(true);
  readonly add = output<void>();
  readonly edit = output<User>();

  protected readonly initials = initialsOf;
  protected readonly place = placeOf;
  protected readonly filter = signal<PeopleFilter>(NO_FILTER);
  protected readonly filtersShown = signal(false);
  private readonly selected = signal<ReadonlySet<number>>(new Set());

  protected readonly figures = computed(() => figuresOf(this.store.users(), this.store.profiles()));
  protected readonly people = computed(() => peopleFor(this.store.users(), this.filter()));
  protected readonly total = computed(() => this.store.users().length - this.store.pending().length);
  protected readonly filtersOn = computed(() => filtersOn(this.filter()));
  protected readonly filtered = computed(() => this.filtersOn() > 0 || !!this.filter().text.trim());
  private readonly selectable = computed(() => this.people().filter((u) => this.canSelect(u)));
  /** Only people who are in sight: a filter never leaves somebody chosen behind it. */
  protected readonly chosen = computed(() => this.selectable().filter((u) => this.selected().has(u.id)));
  protected readonly allChosen = computed(() => this.chosen().length > 0 && this.chosen().length === this.selectable().length);
  protected readonly profileItems = computed((): MenuItem[] => this.store.profiles().map((p) => ({ key: String(p.id), label: p.name })));

  protected narrow(changes: Partial<PeopleFilter>): void {
    this.filter.update((filter) => ({ ...filter, ...changes }));
  }

  protected clearFilter(): void {
    this.filter.set(NO_FILTER);
  }

  protected canSelect(u: User): boolean {
    return u.status === 'active' && !this.store.isMe(u);
  }

  protected isChosen(u: User): boolean {
    return this.selected().has(u.id);
  }

  protected toggle(u: User): void {
    this.selected.update((ids) => (ids.has(u.id) ? new Set([...ids].filter((id) => id !== u.id)) : new Set([...ids, u.id])));
  }

  protected toggleAll(): void {
    this.selected.set(this.allChosen() ? new Set() : new Set(this.selectable().map((u) => u.id)));
  }

  protected clearChosen(): void {
    this.selected.set(new Set());
  }

  protected menuFor(u: User): readonly MenuItem[] {
    if (this.store.isMe(u)) return MINE;
    return u.status === 'active' ? ACTIVE : DEACTIVATED;
  }

  protected act(u: User, key: string): void {
    switch (key) {
      case 'edit': return this.edit.emit(u);
      case 'select': return this.toggle(u);
      case 'view': return void this.store.viewAs(u);
      case 'password': return void this.store.resetPassword(u);
      case 'deactivate': return void this.store.deactivate(u);
      case 'reactivate': return void this.store.reactivate(u);
      case 'delete': return void this.store.remove(u);
    }
  }

  protected async giveProfile(key: string): Promise<void> {
    const profile = this.store.profiles().find((p) => String(p.id) === key);
    if (profile) await this.afterwards(this.store.setProfileOfAll(this.chosen(), profile));
  }

  protected deactivateChosen(): Promise<void> {
    return this.afterwards(this.store.deactivateAll(this.chosen()));
  }

  /** Whoever was not changed stays chosen, to try again; a refused question leaves everybody chosen. */
  private async afterwards(change: Promise<void>): Promise<void> {
    this.store.bulk.set(null);
    await change;
    const result = this.store.bulk();
    if (!result) return;
    const failed = new Set(result.failed.map((f) => f.id));
    this.selected.update((ids) => new Set([...ids].filter((id) => failed.has(id))));
  }
}
