import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ListName, ReferenceService } from '../../core/reference.service';

const LABELS: Record<ListName, string> = { networks: 'Network', sites: 'Site', categories: 'Category' };

/** The network or site picker of the inventory sheets, and the category picker of the task drawer. */
@Component({
  selector: 'app-list-field',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (options().length || waiting() || blank()) {
      <label class="field" [attr.for]="fieldId()">{{ label() }}</label>
      <select [id]="fieldId()" class="input" [disabled]="waiting()" (change)="picked.emit($any($event.target).value)">
        @if (blank(); as text) {
          <option value="" [selected]="!value()">{{ text }}</option>
        }
        @for (o of options(); track o.value) {
          <option [value]="o.value" [selected]="o.value === value()">{{ o.name }}</option>
        }
      </select>
    } @else {
      <label class="field">{{ label() }}</label>
    }
    @if (failed()) {
      <p class="none">Could not load the {{ list() }}. <button type="button" class="btn btn-sm" (click)="ref.load()">Try again</button></p>
    } @else if (!options().length && !waiting() && !blank()) {
      <p class="none">
        A {{ label().toLowerCase() }} must be added in
        @if (canAdd()) {<a routerLink="/admin" [queryParams]="{ tab: 'lists' }">Admin</a>} @else {Admin}
        first.
      </p>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .none { font-size: 13.5px; color: var(--ink-2); margin: 0; }
    select + .none { margin-top: var(--s2); }
    a { color: var(--duty); text-decoration: underline; }
  `],
})
export class ListFieldComponent implements OnInit {
  protected readonly ref = inject(ReferenceService);
  private readonly auth = inject(AuthService);

  readonly list = input.required<ListName>();
  readonly fieldId = input.required<string>();
  /** What the record holds: a network's or category's key, or a site's name. */
  readonly value = input('');
  /** The words for no value, where a record may have none. */
  readonly blank = input('');
  readonly picked = output<string>();

  protected readonly label = computed(() => LABELS[this.list()]);
  /** The current value stays an option, as it is, when the list does not have it. */
  protected readonly options = computed(() => {
    const value = this.value();
    if (this.list() === 'sites') {
      return this.ref.siteNames(value).map((name) => ({ value: name, name }));
    }
    if (this.list() === 'categories') {
      return this.ref.categoryOptions(value).map((c) => ({ value: c.key, name: c.name }));
    }
    const rows = this.ref.networks().map((n) => ({ value: n.key, name: n.name }));
    return !value || rows.some((r) => r.value === value) ? rows : [...rows, { value, name: value }];
  });
  protected readonly waiting = computed(() => !this.ref.loaded() && !this.ref.failed() && !this.value());
  protected readonly failed = computed(() => this.ref.failed() && !this.ref[this.list()]().length);
  protected readonly canAdd = computed(() => this.auth.can('admin', 'manage'));

  ngOnInit(): void {
    void this.ref.load();
  }
}
