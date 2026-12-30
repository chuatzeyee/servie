import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideGripVertical, lucideListPlus } from '@ng-icons/lucide';
import { NetworkColour, Site } from '../../core/models';
import { ListName, ReferenceService } from '../../core/reference.service';
import { AskDialogComponent } from './access/ask-dialog.component';
import { MenuItem, MoreMenuComponent } from './access/more-menu.component';
import { REORDER_STYLES, placeAsked } from './access/reorder.styles';
import { parseErrorDetail } from './admin-error.util';
import { ADMIN_STYLES } from './admin-ui';

/** A network, or a site or category, which have only a name. */
type Row = Site & { colour?: NetworkColour; classification?: string };

export const LISTS: Record<ListName, { title: string; thing: string; longest: number; about: string }> = {
  networks: { title: 'Networks', thing: 'network', longest: 60, about: 'The networks an asset can be connected to. Each one shows in its colour everywhere.' },
  sites: { title: 'Sites', thing: 'site', longest: 40, about: 'The places where your warehouses and keys are.' },
  categories: { title: 'Task categories', thing: 'category', longest: 60, about: 'The kinds of work a task can be.' },
};
const COLOURS: readonly { key: NetworkColour; label: string }[] = [
  { key: 'green', label: 'Green' },
  { key: 'amber', label: 'Amber' },
  { key: 'red', label: 'Red' },
];
/** The key of the row for a new entry, which has none yet. */
const NEW = '';

/** As the server saves a name. */
const oneSpace = (text: string): string => text.trim().replace(/\s+/g, ' ');

/** One list: its entries in order, and a line to add the next. A field saves when it is left or on Enter, if it changed. */
@Component({
  selector: 'app-list-card',
  standalone: true,
  imports: [CdkDrag, CdkDragHandle, CdkDropList, NgIcon, AskDialogComponent, MoreMenuComponent],
  providers: [provideIcons({ lucideGripVertical, lucideListPlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header class="panel-head"><div>
        <h2 #heading tabindex="-1">{{ title() }}</h2>
        <p class="sub">{{ about() }} Each change is saved when you leave the field.</p>
      </div></header>

      @if (rows().length) {
        @if (list() === 'networks') {
          <div class="entry heads" aria-hidden="true"><span></span><span>Name</span><span>Colour</span><span>Classification</span></div>
        }
        <div class="entries" cdkDropList cdkDropListLockAxis="y" (cdkDropListDropped)="drop($event)">
          @for (n of rows(); track n.key; let i = $index) {
            <div class="entry" [class.plain]="list() !== 'networks'" cdkDrag role="group" [attr.aria-label]="n.name">
              <button type="button" class="grip" cdkDragHandle [id]="'grip-' + thing() + '-' + n.key" [attr.aria-label]="'Move ' + n.name + ' with the up and down arrow keys'" (keydown)="key($event, n, i)">
                <ng-icon name="lucideGripVertical" size="16" aria-hidden="true" />
              </button>
              <input class="input name" data-field="name" aria-label="Name" [attr.maxlength]="longest()" autocomplete="off" [value]="n.name" (change)="saveText(n, 'name', $event)" />
              @if (list() === 'networks') {
                <label class="colour">
                  <span class="f-l">Colour</span>
                  <span class="pick">
                    <span class="swatch stamp-{{ n.colour }}" aria-hidden="true"></span>
                    <select class="input" data-field="colour" (change)="save(n, { colour: $any($event.target).value })">
                      @for (c of colours; track c.key) {<option [value]="c.key" [selected]="c.key === n.colour">{{ c.label }}</option>}
                    </select>
                  </span>
                </label>
                <label class="class">
                  <span class="f-l">Classification</span>
                  <input class="input" data-field="classification" maxlength="40" autocomplete="off" placeholder="None" [value]="n.classification ?? ''" (change)="saveText(n, 'classification', $event)" />
                </label>
              }
              <app-more-menu class="menu" [label]="'More for ' + n.name" [items]="acts(i)" (picked)="act($event, n, i)" />
              @if (errors()[n.key]; as message) {<p class="row-error" role="alert">{{ message }}</p>}
            </div>
          }
        </div>
      } @else {
        <div class="empty">
          <ng-icon name="lucideListPlus" size="26" aria-hidden="true" />
          <strong>Nothing here yet</strong>
          <p>{{ about() }} Add your first {{ thing() }} below.</p>
        </div>
      }

      <form class="add" [attr.aria-label]="'New ' + thing()" (submit)="add($event)">
        <label class="new">
          <span class="f-l">New {{ thing() }}</span>
          <input #newName class="input" data-field="name" [attr.maxlength]="longest()" autocomplete="off" [value]="name()" (input)="name.set($any($event.target).value)" />
        </label>
        @if (list() === 'networks') {
          <label class="colour">
            <span class="f-l">Colour</span>
            <span class="pick">
              <span class="swatch stamp-{{ colour() }}" aria-hidden="true"></span>
              <select class="input" data-field="colour" (change)="picked.set($any($event.target).value)">
                @for (c of colours; track c.key) {<option [value]="c.key" [selected]="c.key === colour()">{{ c.label }}</option>}
              </select>
            </span>
          </label>
          <label class="class">
            <span class="f-l">Classification</span>
            <input class="input" data-field="classification" maxlength="40" autocomplete="off" [value]="classification()" (input)="classification.set($any($event.target).value)" />
          </label>
        }
        <button type="submit" class="btn btn-primary" [disabled]="!name().trim()">Add</button>
        @if (errors()[newKey]; as message) {<p class="row-error" role="alert">{{ message }}</p>}
      </form>
    </section>
    <app-ask-dialog #dialog />
  `,
  styles: [
    ADMIN_STYLES,
    REORDER_STYLES,
    `
    h2:focus { outline: none; }
    .input { height: 40px; min-width: 0; padding-block: 0; font-size: 15px; }
    .entry {
      display: grid; grid-template-columns: 32px minmax(0, 2fr) 158px minmax(0, 1.3fr) auto; grid-template-areas: 'grip name colour class menu' '. error error error error';
      align-items: center; column-gap: var(--s3); padding: var(--s2) var(--s4) var(--s2) var(--s3); border-top: 1px solid var(--line-soft);
    }
    .entry.plain { grid-template-columns: 32px minmax(0, 1fr) auto; grid-template-areas: 'grip name menu' '. error error'; }
    .entry.heads { grid-template-columns: 32px minmax(0, 2fr) 158px minmax(0, 1.3fr) 36px; grid-template-areas: none; padding-block: 0 6px; border-top: 0; color: var(--ink-3); font-size: 13.5px; }
    .grip { grid-area: grip; }
    .name { grid-area: name; }
    .entry .colour { grid-area: colour; }
    .entry .class { grid-area: class; }
    .menu { grid-area: menu; }
    .entry .f-l { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .f-l { color: var(--ink-2); font-size: 14px; }
    .pick { display: flex; align-items: center; gap: var(--s2); min-width: 0; }
    .swatch { flex: none; width: 18px; height: 18px; border: 1.5px solid currentColor; border-radius: 5px; }
    .pick .input { padding-inline: 12px 32px; }
    .add { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s3); padding: var(--s4); border-top: 1px solid var(--line); }
    .add label { display: grid; gap: 4px; min-width: 0; }
    .add .new { flex: 2 1 200px; }
    .add .colour { flex: 0 0 158px; }
    .add .class { flex: 1 1 140px; }
    .add .btn { min-height: 40px; }
    .row-error { grid-area: error; width: 100%; margin: var(--s1) 0 0; color: var(--danger); font-size: 14px; }
    @media (max-width: 720px) {
      .entry.heads { display: none; }
      .entry:not(.plain) { grid-template-columns: 44px minmax(0, 1fr) minmax(0, 1fr) 44px; grid-template-areas: 'grip name name menu' 'colour colour class class' 'error error error error'; }
      .entry .colour, .entry .class { margin-top: var(--s2); }
      .entry.plain { grid-template-columns: 44px minmax(0, 1fr) 44px; }
      .entry { column-gap: var(--s2); padding: var(--s3) var(--s2); }
      .entry:not(.plain) .f-l { position: static; display: block; width: auto; height: auto; margin-bottom: 4px; clip-path: none; }
      .add { padding: var(--s3); }
      .add label, .add .colour { flex: 1 1 130px; }
      .add .new, .add .btn { flex: 1 1 100%; }
    }
    @media (max-width: 720px), (pointer: coarse) { .input { height: 44px; font-size: 16px; } .add .btn { min-height: 44px; } }
    `,
  ],
})
export class ListCardComponent {
  protected readonly ref = inject(ReferenceService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly dialog = viewChild.required<AskDialogComponent>('dialog');
  private readonly newName = viewChild<ElementRef<HTMLElement>>('newName');

  readonly list = input.required<ListName>();
  /** The entries by key in the order they were just put in, until the server has answered. */
  private readonly order = signal<readonly string[] | null>(null);
  protected readonly rows = computed<Row[]>(() => {
    const [rows, order] = [this.ref[this.list()]() as Row[], this.order()];
    return order ? [...rows].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : rows;
  });
  protected readonly about = computed(() => LISTS[this.list()].about);
  protected readonly title = computed(() => LISTS[this.list()].title);
  protected readonly thing = computed(() => LISTS[this.list()].thing);
  protected readonly longest = computed(() => LISTS[this.list()].longest);
  protected readonly colours = COLOURS;
  protected readonly newKey = NEW;
  /** What was refused, by the key of its row. */
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly name = signal('');
  protected readonly classification = signal('');
  protected readonly picked = signal<NetworkColour | null>(null);
  /** For a new network: the one picked, or the first that no network has. */
  protected readonly colour = computed<NetworkColour>(() => {
    const used = new Set(this.ref.networks().map((n) => n.colour));
    return this.picked() ?? COLOURS.find((c) => !used.has(c.key))?.key ?? COLOURS[0].key;
  });
  private busy = false;

  protected async saveText(row: Row, field: 'name' | 'classification', event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const held = row[field] ?? '';
    const typed = field === 'name' ? oneSpace(input.value) : input.value.trim();
    if (typed === held || (field === 'name' && !typed)) {
      input.value = held;
      this.report(row.key, '');
      return;
    }
    await this.save(row, { [field]: typed });
  }

  protected save(row: Row, changes: Partial<Row>): Promise<boolean> {
    return this.attempt(row.key, () => this.ref.update(this.list(), row.key, changes), `Could not save the ${this.thing()}.`);
  }

  protected acts(index: number): MenuItem[] {
    return [
      { key: 'up', label: 'Move up', disabled: index === 0 },
      { key: 'down', label: 'Move down', disabled: index === this.rows().length - 1 },
      { key: 'delete', label: `Delete ${this.thing()}`, danger: true },
    ];
  }
  protected act(key: string, row: Row, index: number): void {
    if (key === 'delete') this.remove(row);
    else void this.move(row, index, index + (key === 'up' ? -1 : 1));
  }
  protected drop(event: CdkDragDrop<unknown>): void {
    if (event.previousIndex !== event.currentIndex) void this.move(this.rows()[event.previousIndex], event.previousIndex, event.currentIndex);
  }
  protected key(event: KeyboardEvent, row: Row, index: number): void {
    const to = placeAsked(event, index, this.rows().length);
    if (to !== null) void this.move(row, index, to);
  }

  private async move(row: Row, from: number, to: number): Promise<void> {
    await this.once(async () => {
      const keys = this.rows().map((r) => r.key);
      keys.splice(to, 0, ...keys.splice(from, 1));
      this.order.set(keys);
      // moving the row takes the focus away
      this.focusLater(() => this.host.nativeElement.querySelector<HTMLElement>(`#grip-${this.thing()}-${row.key}`));
      await this.save(row, { sort: to });
      this.order.set(null);
    });
  }

  private remove(row: Row): void {
    this.dialog().ask({ title: `Delete ${row.name}?`, body: `You can only delete a ${this.thing()} that nothing uses. This can't be undone.`, action: 'Delete', danger: true, failed: `Could not delete the ${this.thing()}.` }, async () => {
      await this.ref.remove(this.list(), row.key);
      this.focusLater(() => this.heading()?.nativeElement);
    });
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    const name = oneSpace(this.name());
    if (!name) return;
    const row = this.list() === 'networks' ? { name, colour: this.colour(), classification: this.classification().trim() } : { name };
    await this.once(async () => {
      if (!(await this.attempt(NEW, () => this.ref.add(this.list(), row), `Could not add the ${this.thing()}.`))) return;
      this.name.set('');
      this.classification.set('');
      this.picked.set(null);
      this.focusLater(() => this.newName()?.nativeElement);
    });
  }

  /** A second press while the first is on its way does nothing. */
  private async once(action: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await action();
    } finally {
      this.busy = false;
    }
  }

  private async attempt(key: string, change: () => Promise<unknown>, failed: string): Promise<boolean> {
    this.report(key, '');
    try {
      await change();
      return true;
    } catch (err: unknown) {
      this.report(key, parseErrorDetail(err) ?? failed);
      return false;
    }
  }

  private report(key: string, message: string): void {
    this.errors.update((all) => ({ ...all, [key]: message }));
  }

  private focusLater(target: () => HTMLElement | null | undefined): void {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }
}
