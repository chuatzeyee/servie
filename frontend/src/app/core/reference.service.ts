import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { Network, Reference, TaskCategory } from './models';

/** The lists that Admin edits, as the API names them. */
export type ListName = 'networks' | 'sites' | 'categories';

/** The lists an administrator edits (`/api/reference`). Pages that show one call `load()`. */
@Injectable({ providedIn: 'root' })
export class ReferenceService {
  private readonly api = inject(ApiService);
  private readonly lists = signal<Reference | null>(null);
  private readonly lastFailed = signal(false);
  private asked = 0;
  private shown = 0;

  /** False until the first answer: an empty list then means "not known", not "none". */
  readonly loaded = computed(() => this.lists() !== null);
  /** The last read did not work; what was read before still shows. */
  readonly failed = this.lastFailed.asReadonly();
  readonly networks = computed(() => this.lists()?.networks ?? []);
  readonly sites = computed(() => this.lists()?.sites ?? []);
  readonly categories = computed(() => this.lists()?.categories ?? []);
  /** What a new task gets until another is picked: `other` when it is listed, as the server does. */
  readonly defaultCategory = computed(() => (this.categoryNames().has('other') ? 'other' : ''));
  private readonly categoryNames = computed(() => new Map(this.categories().map((c) => [c.key, c.name])));
  private readonly networkByKey = computed(() => new Map(this.networks().map((n) => [n.key, n])));

  async load(): Promise<void> {
    const turn = ++this.asked;
    try {
      const lists = await firstValueFrom(this.api.get<Reference>('/reference'));
      if (turn < this.shown) return; // a later request was answered first
      this.shown = turn;
      this.lists.set(lists);
      this.lastFailed.set(false);
    } catch {
      if (turn > this.shown) this.lastFailed.set(true);
    }
  }

  /** Every site's name, in order, and last `held` when it is a name the list does not have. */
  siteNames(held = ''): string[] {
    const names = this.sites().map((s) => s.name);
    return !held || names.includes(held) ? names : [...names, held];
  }

  /** Empty while the list is on its way, so that no key shows for a moment; the key itself when the
   *  list has no such category or could not be read. */
  categoryName(key: string): string {
    return this.categoryNames().get(key) ?? (this.loaded() || this.failed() ? key : '');
  }

  /** Every category, in order, and last `held` when it is a key the list does not have. */
  categoryOptions(held = ''): Pick<TaskCategory, 'key' | 'name'>[] {
    const rows = this.categories();
    return !held || this.categoryNames().has(held) ? rows : [...rows, { key: held, name: this.categoryName(held) }];
  }

  /** The key itself while the list has not loaded, or when it has no such network. */
  networkName(key: string): string {
    return this.networkByKey().get(key)?.name ?? key;
  }

  /** The classes of a network's stamp; without a colour when the network is not known. */
  networkStamp(key: string): string {
    const network = this.networkByKey().get(key);
    return network ? `stamp stamp-${network.colour}` : 'stamp';
  }

  add(list: ListName, row: Partial<Network>): Promise<unknown> {
    return this.thenLoad(firstValueFrom(this.api.post(`/reference/${list}`, row)));
  }

  /** `sort` is the new place in the list, from 0; the server renumbers the rest. */
  update(list: ListName, key: string, changes: Partial<Omit<Network, 'key'>>): Promise<unknown> {
    return this.thenLoad(firstValueFrom(this.api.patch(`/reference/${list}/${key}`, changes)));
  }

  remove(list: ListName, key: string): Promise<unknown> {
    return this.thenLoad(firstValueFrom(this.api.delete(`/reference/${list}/${key}`)));
  }

  private async thenLoad<T>(change: Promise<T>): Promise<T> {
    const saved = await change;
    await this.load();
    return saved;
  }
}
