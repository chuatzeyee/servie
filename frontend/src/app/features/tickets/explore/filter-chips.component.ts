import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch, lucideX } from '@ng-icons/lucide';
import { FacetRow, Facets, TicketFilters } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { FacetComboboxComponent } from './facet-combobox.component';
import { LoadErrorComponent } from './load-error.component';

export type FilterKey = keyof TicketFilters;

interface Dimension {
  key: FilterKey;
  label: string;
  facet: keyof Facets;
}

/** Every Explore filter, in chip order. */
export const DIMENSIONS: readonly Dimension[] = [
  { key: 'topic', label: 'Topic', facet: 'topics' },
  { key: 'family', label: 'Family', facet: 'families' },
  { key: 'application', label: 'Application', facet: 'applications' },
  { key: 'team', label: 'Team', facet: 'teams' },
  { key: 'kind', label: 'Kind', facet: 'kinds' },
  { key: 'department', label: 'Department', facet: 'departments' },
  { key: 'state', label: 'State', facet: 'states' },
  { key: 'priority', label: 'Priority', facet: 'priorities' },
];

interface ChipView extends Dimension {
  options: FacetRow[];
  value: string;
}

/** Narrow a facet label to the filter's type and apply it through the store. */
export function applyFilter(store: TicketsStore, key: FilterKey, value: string): void {
  if (key !== 'kind') {
    store.setFilter(key, value);
  } else if (value === 'Issue' || value === 'Enquiry' || value === '') {
    store.setFilter('kind', value);
  }
}

/** Explore's filter row: search (debounced by the store), one combobox chip per dimension, Clear all. */
@Component({
  selector: 'app-explore-filter-chips',
  standalone: true,
  imports: [NgIcon, FacetComboboxComponent, LoadErrorComponent],
  providers: [provideIcons({ lucideSearch, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="row" role="search" aria-label="Filter tickets">
      <label class="search">
        <ng-icon name="lucideSearch" size="16" class="lens" />
        <span class="visually-hidden">Search tickets</span>
        <input #search type="search" placeholder="Search tickets" autocomplete="off" enterkeyhint="search"
          [value]="text()" (input)="onSearch($event)" />
        @if (text()) {
          <button type="button" class="wipe" aria-label="Clear search" (click)="clearSearch()">
            <ng-icon name="lucideX" size="14" />
          </button>
        } @else {
          <kbd aria-hidden="true">/</kbd>
        }
      </label>
      <div class="chips">
        @for (c of chips(); track c.key) {
          <app-facet-combobox [class.on]="!!c.value" [label]="c.label" [options]="c.options" [value]="c.value" [disabled]="!store.facets()"
            (pick)="set(c.key, $event)" (cleared)="set(c.key, '')" />
        }
        @if (active()) {
          <button type="button" class="link clear-all" (click)="store.clearFilters()">Clear all</button>
        }
      </div>
    </div>
    @if (store.facetsError(); as err) {
      <app-load-error class="err" title="Filter values could not be loaded" [message]="err" (retry)="store.retry()" />
    }
  `,
  styles: `
    /* chips are flex items of the row on wide screens, so they wrap one by one after the search box */
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); }
    .chips { display: contents; }
    .search {
      position: relative; flex: 1 1 220px; min-width: 200px; max-width: 320px; margin-right: var(--s2);
      display: flex; align-items: center;
    }
    .lens { position: absolute; left: 12px; color: var(--ink-3); pointer-events: none; }
    input {
      width: 100%; height: var(--ta-ctl-h); padding: 0 36px; border: 1px solid var(--line); border-radius: var(--ta-ctl-r);
      background: var(--well); color: var(--ink); font: inherit; font-size: var(--t-small); box-shadow: var(--neu-inset);
      transition: border-color var(--dur-1, 140ms) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    input::placeholder { color: var(--ink-3); }
    input:focus { outline: none; border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .lens { transition: color var(--dur-1) var(--ease-out); }
    .search:focus-within .lens { color: var(--ink-2); }
    input::-webkit-search-cancel-button { display: none; }
    kbd {
      position: absolute; right: 10px; min-width: 20px; padding: 1px 6px; border: 1px solid var(--line-strong);
      border-radius: 5px; color: var(--ink-3); font-family: var(--font-mono); font-size: 11px; text-align: center;
    }
    .wipe {
      position: absolute; right: 4px; display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; border: 0; border-radius: 999px; background: transparent; color: var(--ink-2); cursor: pointer;
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
    }
    .wipe ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .wipe:active ng-icon { transform: scale(0.9); }
    .link {
      flex: none; height: var(--ta-ctl-h); padding: 0 var(--s2); border: 0; background: transparent; color: var(--duty-hover);
      font: inherit; font-size: var(--t-small); font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .clear-all { margin-left: auto; }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 6px; }
    .err { margin-top: var(--s2); }
    @media (hover: hover) {
      input:hover:not(:focus) { border-color: var(--line-strong); }
      .wipe:hover { background: var(--raise); color: var(--ink); }
      .wipe:hover:not(:active) ng-icon { transform: scale(1.1); }
      .link:hover { text-decoration: underline; }
    }
    @media (max-width: 1000px) {
      .search { flex-basis: 100%; max-width: none; margin-right: 0; }
      input { font-size: 16px; }
    }
    @media (pointer: coarse) {
      kbd { display: none; }
      input { height: 44px; }
      .wipe { width: 36px; height: 36px; }
    }
    /* phones: the chips scroll sideways in one row, set filters first */
    @media (max-width: 600px) {
      .chips {
        display: flex; flex: 1 1 100%; gap: var(--s1); min-width: 0; overflow-x: auto; scrollbar-width: none;
        margin: 0 calc(-1 * var(--s3)); padding: 2px var(--s3); scroll-padding: 0 var(--s3);
      }
      .chips::-webkit-scrollbar { display: none; }
      .chips app-facet-combobox { flex: none; }
      .chips app-facet-combobox.on { order: -1; }
      .clear-all { order: -2; margin-left: 0; }
    }
  `,
})
export class FilterChipsComponent {
  protected readonly store = inject(TicketsStore);
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');

  /** What the box shows; the store debounces the URL write, so a burst of typing is one request. */
  protected readonly text = signal(this.store.view().q);

  protected readonly chips = computed<ChipView[]>(() => {
    const facets = this.store.facets();
    const filters = this.store.view().filters;
    return DIMENSIONS.map((d) => ({ ...d, options: facets?.[d.facet] ?? [], value: filters[d.key] ?? '' })).filter(
      // hide dimensions with no values in the period (no priorities, no departments for walk-ups)
      (c) => !facets || c.options.length > 0 || c.value !== '',
    );
  });

  protected readonly active = computed(() => {
    const v = this.store.view();
    return v.q !== '' || Object.keys(v.filters).length > 0;
  });

  constructor() {
    // follow outside changes (Clear all, Back) unless the user is typing in the box
    effect(
      () => {
        const q = this.store.view().q;
        untracked(() => {
          if (document.activeElement !== this.search().nativeElement) this.text.set(q);
        });
      },
      { allowSignalWrites: true },
    );
  }

  focusSearch(): void {
    const el = this.search().nativeElement;
    el.focus();
    el.select();
  }

  protected onSearch(event: Event): void {
    const q = (event.target as HTMLInputElement).value;
    this.text.set(q);
    this.store.patch({ q });
  }

  protected clearSearch(): void {
    this.text.set('');
    this.store.patch({ q: '' });
    this.search().nativeElement.focus();
  }

  protected set(key: FilterKey, value: string): void {
    applyFilter(this.store, key, value);
  }
}
