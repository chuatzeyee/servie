import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Asset, Variance } from '../../core/models';
import { SEG_STYLES } from '../shared/page-styles';
import { assetName, findAssets } from './stocktake-model';

type Side = 'missing' | 'sighted';

/** The two lists of a count: what is still missing and what was sighted. Narrowed by the text that is given. */
@Component({
  selector: 'app-stocktake-items',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="top">
      <div class="seg" role="group" aria-label="Which assets">
        <button type="button" [class.on]="side() === 'missing'" [attr.aria-pressed]="side() === 'missing'" (click)="side.set('missing')">
          {{ pickable() ? 'Still missing' : 'Missing' }}<span class="n">{{ variance().missing.length }}</span>
        </button>
        <button type="button" [class.on]="side() === 'sighted'" [attr.aria-pressed]="side() === 'sighted'" (click)="side.set('sighted')">
          Sighted<span class="n">{{ variance().sighted.length }}</span>
        </button>
      </div>
    </div>
    @if (find().trim() && all().length) {
      <p class="narrowed">{{ found().length }} of {{ all().length }} match "{{ find().trim() }}"</p>
    }
    <ul [class.scroll]="scroll()" [attr.tabindex]="scroll() && found().length ? 0 : null" [attr.aria-label]="side() === 'missing' ? 'Missing assets' : 'Sighted assets'">
      @for (a of found(); track a.id) {
        <li>
          @if (pickable() && side() === 'missing') {
            <button type="button" class="item" (click)="pick.emit(a)" [attr.aria-label]="'Mark ' + a.inventory_number + ' as sighted'">
              <span class="what"><b class="mono">{{ a.inventory_number }}</b><span>{{ name(a) }}</span></span>
              <span class="act">Mark sighted</span>
            </button>
          } @else {
            <div class="item">
              <span class="what"><b class="mono">{{ a.inventory_number }}</b><span>{{ name(a) }}</span></span>
              @if (a.assigned_to) {<span class="who">{{ a.assigned_to }}</span>}
            </div>
          }
        </li>
      }
    </ul>
    @if (!all().length) {
      <p class="nothing" [class.good]="side() === 'missing' && variance().total_expected">
        @if (!variance().total_expected) {There are no assets in this warehouse.}
        @else if (side() === 'missing') {Nothing is missing.}
        @else {Nothing sighted yet.}
      </p>
    }
  `,
  styles: [SEG_STYLES, `
    :host { display: block; min-width: 0; }
    .top { padding: var(--s3) var(--items-x, var(--s4)); }
    .seg { display: flex; }
    .seg > button { flex: 1 1 0; }
    .narrowed { margin: 0; padding: 0 var(--items-x, var(--s4)) var(--s2); color: var(--ink-3); font-size: 13.5px; overflow-wrap: anywhere; }
    ul { margin: 0; padding: 0; border-top: 1px solid var(--line-soft); list-style: none; }
    ul:empty { display: none; }
    ul.scroll { max-height: min(56vh, 520px); overflow-y: auto; }
    ul:focus-visible, .item:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    li + li { border-top: 1px solid var(--line-soft); }
    .item { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); width: 100%; min-height: 56px; padding: var(--s2) var(--items-x, var(--s4)); border: 0; background: none; color: inherit; font: inherit; text-align: left; }
    button.item { cursor: pointer; }
    button.item:active { background: var(--well); }
    .what { display: grid; gap: 1px; min-width: 0; overflow-wrap: anywhere; }
    .what b { color: var(--ink); font-size: 14.5px; font-weight: 600; }
    .what span, .who { color: var(--ink-3); font-size: 13.5px; }
    .who { text-align: right; }
    .act { flex: none; color: var(--duty); font-size: 13.5px; font-weight: 600; }
    .nothing { margin: 0; padding: var(--s5) var(--s4); border-top: 1px solid var(--line-soft); color: var(--ink-3); font-size: 14.5px; text-align: center; }
    .nothing.good { color: var(--ok); font-weight: 600; }
    @media (hover: hover) { button.item:hover { background: var(--raise); } }
    @media (max-width: 600px) { .top, .item, .narrowed { padding-inline: var(--items-x, var(--s3)); } }
  `],
})
export class StocktakeItemsComponent {
  readonly variance = input.required<Variance>();
  /** Narrows both lists to what contains this. */
  readonly find = input('');
  /** A missing asset can be marked as sighted from the list. */
  readonly pickable = input(false);
  /** The list scrolls in its own box, beside something that must stay in view. */
  readonly scroll = input(false);
  readonly pick = output<Asset>();

  readonly side = signal<Side>('missing');
  protected readonly name = assetName;
  protected readonly all = computed(() => this.variance()[this.side()]);
  protected readonly found = computed(() => findAssets(this.all(), this.find()));
}
