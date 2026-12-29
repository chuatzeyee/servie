import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';
import { Rule } from '../models';
import { fmtInt } from '../ui/chart-math';
import { RuleRowComponent } from './rule-row.component';
import { KIND_LABEL, RuleGroup } from './rules-model';

/** Groups rendered before "Show more": keeps the first paint light. */
const GROUP_PAGE = 40;

/**
 * The rule list: a group of one rule is a single row; a group of several is a summary row
 * (label, count, total hits) that opens with a height transition. Searching opens every group.
 */
@Component({
  selector: 'app-rule-groups',
  standalone: true,
  imports: [NgIcon, RuleRowComponent],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="groups">
      @for (g of visible(); track g.key; let i = $index) {
        <li class="group" [class.open]="isOpen(g)">
          @if (g.rules.length === 1) {
            <app-rule-row [rule]="g.rules[0]" [showLabel]="true" [hits]="hitsFor(g.rules[0])" [isManager]="isManager()"
              (updated)="updated.emit($event)" (openEditor)="openEditor.emit($event)" (remove)="remove.emit($event)" />
          } @else {
            <button type="button" class="g-sum" [attr.aria-expanded]="isOpen(g)" [attr.aria-controls]="'rule-group-' + i" (click)="toggle(g.key)">
              <span class="chev"><ng-icon name="lucideChevronRight" size="16" aria-hidden="true" /></span>
              <span class="g-text"><span class="g-label">{{ g.label }}</span><span class="g-meta">{{ kindLabel[g.kind] }}, {{ g.rules.length }} rules</span></span>
              <span class="g-hits">@if (g.hits !== null) {<span class="enter-fade">{{ fmt(g.hits) }}</span><span class="cap"> hits</span>}</span>
            </button>
            <div class="g-body" [id]="'rule-group-' + i" [attr.inert]="isOpen(g) ? null : ''">
              <div class="g-inner">
                @for (r of g.rules; track r.id) {
                  <app-rule-row [rule]="r" [hits]="hitsFor(r)" [isManager]="isManager()"
                    (updated)="updated.emit($event)" (openEditor)="openEditor.emit($event)" (remove)="remove.emit($event)" />
                }
              </div>
            </div>
          }
        </li>
      }
    </ul>
    @if (more() > 0) {
      <button type="button" class="btn more" (click)="limit.set(groups().length)">Show {{ fmt(more()) }} more</button>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s3); }
    .groups { margin: 0; padding: 0; list-style: none; }
    .group { padding: 2px 0; border-bottom: 1px solid var(--line-soft); }
    .group:last-child { border-bottom: 0; }
    .g-sum {
      display: grid; grid-template-columns: var(--rule-cols); align-items: center; gap: var(--s1) var(--rule-gap, 12px); width: 100%;
      min-height: 48px; padding: 6px var(--s2); border: 0; border-radius: var(--r1); background: transparent; color: inherit;
      font: inherit; font-size: var(--t-small); text-align: left; cursor: pointer; transition: background-color var(--dur-1) var(--ease-out);
    }
    @media (hover: hover) { .g-sum:hover { background: var(--raise); } }
    .g-sum:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .chev { display: grid; place-items: center; width: 34px; height: 24px; color: var(--ink-3); }
    .chev ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .open .chev ng-icon { transform: rotate(90deg); }
    @media (hover: hover) { .group:not(.open) .g-sum:hover .chev ng-icon { transform: translateX(2px); } }
    .g-text { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s2); min-width: 0; }
    .g-label { color: var(--ink); font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    .g-meta { color: var(--ink-3); font-size: 12px; }
    .g-hits { grid-column: 4; text-align: right; color: var(--ink); font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .cap { display: none; }
    .g-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-3) var(--ease-out); }
    .open .g-body { grid-template-rows: 1fr; }
    .g-inner { min-height: 0; overflow: hidden; border-radius: var(--r2); transition: background-color var(--dur-3) var(--ease-out); }
    .open .g-inner { margin-bottom: 6px; background: color-mix(in srgb, var(--inset) 55%, transparent); }
    .more { align-self: center; }
    @container rules (max-width: 640px) {
      .g-sum { grid-template-columns: auto minmax(0, 1fr) auto; padding: var(--s2) 0; }
      .chev { width: 20px; }
      .g-hits { grid-column: 3; }
      .cap { display: inline; color: var(--ink-3); font-family: var(--font-ui); font-weight: 400; }
      .open .g-inner { padding: 0 var(--s2); }
    }
  `,
})
export class RuleGroupsComponent {
  readonly groups = input.required<RuleGroup[]>();
  readonly hits = input<Record<string, number> | null>(null);
  readonly isManager = input(false);
  /** A search is active: every group shows the rules that matched. */
  readonly searching = input(false);
  readonly updated = output<Rule>();
  readonly openEditor = output<Rule>();
  readonly remove = output<Rule>();

  protected readonly kindLabel = KIND_LABEL;
  protected readonly fmt = fmtInt;
  /** Multi-rule groups the user opened (they start collapsed). */
  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly limit = signal(GROUP_PAGE);
  protected readonly visible = computed(() => this.groups().slice(0, this.limit()));
  protected readonly more = computed(() => this.groups().length - this.visible().length);

  protected isOpen(g: RuleGroup): boolean {
    return this.searching() || this.expanded().has(g.key);
  }

  protected toggle(key: string): void {
    const next = new Set(this.expanded());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.expanded.set(next);
  }

  protected hitsFor(r: Rule): number | null {
    const hits = this.hits();
    return hits ? (hits[String(r.id)] ?? 0) : null;
  }
}
