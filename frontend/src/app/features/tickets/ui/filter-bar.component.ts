import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSlidersHorizontal } from '@ng-icons/lucide';
import { Compare, Noise, Scope } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { PHONE_QUERY, mediaSignal } from './motion';
import { ExclusionsButtonComponent } from './exclusions-button.component';
import { PeriodPickerComponent } from './period-picker.component';
import { SegmentOption, SegmentedComponent } from './segmented.component';
import { SheetComponent } from './sheet.component';
import { TopicPickerComponent } from './topic-picker.component';

const COMPARE_OPTIONS: readonly { value: Compare; label: string; mid: string; short: string }[] = [
  { value: 'prev', label: 'vs previous period', mid: 'vs previous', short: 'Previous' },
  { value: 'yoy', label: 'vs last year', mid: 'vs last year', short: 'Last year' },
  { value: 'none', label: 'No comparison', mid: 'No comparison', short: 'None' },
];

const SCOPE_LABEL: Record<Scope, string> = { '': 'All', interaction: 'Walk-ups', incident: 'Incidents' };

/**
 * Second row of the Ticket Analyser chrome: period, comparison, scope, the alerts switch and the excluded topics.
 * Desktop shows everything inline. Tablets keep period and scope inline and move comparison and the alerts
 * switch into a Filters sheet; phones keep only the period inline and put scope there too.
 */
@Component({
  selector: 'app-filter-bar',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet, ExclusionsButtonComponent, PeriodPickerComponent, SegmentedComponent, SheetComponent, TopicPickerComponent],
  providers: [provideIcons({ lucideSlidersHorizontal })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar" [class.compact]="compact()" role="toolbar" aria-label="Period and filters">
      <app-period-picker class="period"
        [range]="store.range()"
        [today]="store.today()"
        [dataThrough]="store.dataThrough()"
        [fyMonth]="store.fyMonth()"
        (rangeChange)="store.setRange($event)"
      />

      <div class="main">
        @if (!compact()) {
          <label class="compare">
            <span class="visually-hidden">Comparison</span>
            <select [value]="store.view().compare" (change)="setCompare($any($event.target).value)">
              @for (o of compareOptions; track o.value) {
                <option [value]="o.value" [selected]="o.value === store.view().compare">{{ narrow() ? o.mid : o.label }}</option>
              }
            </select>
          </label>
        }
        @if (!phone() && !(compact() && onReports())) {
          <div class="scope-wrap">
            <tk-segmented label="Scope" [options]="scopeOptions()" [value]="shownScope()" [disabled]="onReports()"
              [reserveCounts]="!tight()" (change)="setScope($event)" />
            @if (onReports()) {
              <span class="note" title="Reports always cover walk-ups and incidents">Always both datasets</span>
            }
          </div>
        }
      </div>

      @if (!compact() && !onReports()) {
        <div class="rare">
          <ng-container [ngTemplateOutlet]="noiseSwitch" />
          <tk-exclusions-button />
        </div>
      }

      @if (compact()) {
        <button type="button" class="more" (click)="sheetOpen.set(true)" aria-haspopup="dialog" [attr.aria-expanded]="sheetOpen()"
          [attr.aria-label]="'Filters: ' + summary()">
          <ng-icon name="lucideSlidersHorizontal" size="16" />
          <span class="more-label">{{ phone() && !onReports() ? scopeLabel() : 'Filters' }}</span>
          @if (customised()) {<span class="badge" aria-hidden="true"></span>}
        </button>
      }
    </div>

    <ng-template #noiseSwitch let-inSheet="inSheet">
      <button type="button" class="switch" role="switch" [attr.aria-checked]="store.view().noise === 'hide'"
        (click)="setNoise(store.view().noise === 'hide' ? 'show' : 'hide')">
        <span class="track" aria-hidden="true"><span class="thumb"></span></span>
        <!-- in the sheet the section heading shows the words, so the label stays for screen readers only -->
        <span [class.sr-only]="inSheet" title="Hide monitoring alerts, excluded topics and unclassified tickets">Hide alerts<span class="visually-hidden"> and unclassified tickets</span><span class="count mono" [class.ghost]="store.noiseCount() === null" [class.gone]="narrow()"> ({{ (store.noiseCount() ?? 0).toLocaleString('en-SG') }})</span></span>
      </button>
    </ng-template>

    @if (compact()) {
      <tk-sheet title="Filters" [open]="sheetOpen()" (closed)="sheetOpen.set(false)">
        <div class="sheet-body">
          @if (phone()) {
            <section>
              <h3>Scope</h3>
              @if (onReports()) {
                <p class="note">Reports always cover walk-ups and incidents.</p>
              } @else {
                <tk-segmented label="Scope" [stretch]="true" [options]="scopeOptions()" [value]="shownScope()"
                  [reserveCounts]="true" (change)="setScope($event)" />
              }
            </section>
          }
          <section>
            <h3>Compare with</h3>
            <tk-segmented label="Comparison" [stretch]="true" [options]="compareSegments" [value]="store.view().compare"
              (change)="setCompare($event)" />
          </section>
          @if (!onReports()) {
            <section class="row">
              <div>
                <h3>Hide alerts</h3>
                <p class="note">Monitoring alerts, excluded topics and unclassified tickets drop out of the rankings.</p>
              </div>
              <ng-container [ngTemplateOutlet]="noiseSwitch" [ngTemplateOutletContext]="{ inSheet: true }" />
            </section>
            <section>
              <h3>Excluded topics</h3>
              <p class="note">Left out with the alerts. Tick topics that are not incidents or problems.</p>
              <tk-topic-picker [height]="260" />
            </section>
          }
          <button type="button" class="btn btn-primary done" (click)="sheetOpen.set(false)">Done</button>
        </div>
      </tk-sheet>
    }
  `,
  styles: `
    :host { display: block; }
    /* the chrome's grid (tickets-shell): the period under the title, the filters under the tabs, the rarer switches at the right edge */
    .bar { display: grid; grid-template-columns: var(--ta-cols, 320px minmax(0, 1fr) auto); align-items: center; gap: var(--s2); }
    .period { min-width: 0; }
    .main, .rare { display: flex; align-items: center; gap: var(--s2); min-width: 0; }
    .bar.compact { display: flex; }
    .compact .period { flex: 1 1 auto; }
    .compact .main { flex: none; }
    .compact .main:empty { display: none; }
    button, select { font: inherit; color: inherit; }
    button:focus-visible, select:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    select {
      height: var(--ta-ctl-h); padding: 0 30px 0 var(--s3); border-radius: var(--ta-ctl-r); border: 1px solid var(--line);
      background-color: var(--well); box-shadow: var(--neu-inset);
      color: var(--ink); font-size: var(--t-small); font-weight: 500; cursor: pointer; appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23948a78' stroke-width='1.6' stroke-linecap='round'/%3E%3C/svg%3E");
      background-repeat: no-repeat; background-position: right 11px center;
      transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    select:focus-visible { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .scope-wrap { display: inline-flex; align-items: center; gap: var(--s2); min-width: 0; }
    .count { color: var(--ink-3); font-size: var(--t-label); }
    .count.ghost { visibility: hidden; }
    .count.gone { display: none; }
    .note { margin: 0; font-size: var(--t-small); color: var(--ink-3); line-height: 1.45; }
    .switch {
      display: inline-flex; align-items: center; gap: var(--s2); height: var(--ta-ctl-h); padding: 0 var(--s1); flex: none;
      border: 0; border-radius: var(--r1); background: transparent; color: var(--ink-2); font-size: var(--t-small); cursor: pointer;
      transition: color var(--dur-1) var(--ease-out);
    }
    /* a console toggle: the track is a recessed slot, the knob a raised key that settles into place */
    .track {
      position: relative; width: 30px; height: 18px; border-radius: 999px; background: var(--line-strong); flex: none;
      box-shadow: var(--neu-inset); transition: background var(--dur-2) var(--ease-out);
    }
    .thumb {
      position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--ink-2);
      box-shadow: var(--neu-key);
      transition: transform var(--dur-2) var(--ease-key), width var(--dur-1) var(--ease-out), background var(--dur-2) var(--ease-out);
    }
    .switch[aria-checked='true'] .track { background: var(--duty); }
    .switch[aria-checked='true'] .thumb { transform: translateX(12px); background: var(--duty-ink); }
    .switch:active .thumb { width: 17px; }
    .switch[aria-checked='true']:active .thumb { transform: translateX(9px); }
    .more {
      position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      height: var(--ta-ctl-h); padding: 0 var(--s3); flex: none;
      border: 1px solid var(--line); border-radius: var(--ta-ctl-r); background: var(--raise); color: var(--ink);
      font-size: var(--t-small); font-weight: 600; cursor: pointer; box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .more ng-icon { color: var(--ink-3); transition: transform var(--dur-2) var(--ease-key); }
    .more:active { transform: scale(0.97); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .more[aria-expanded='true'] { background: var(--well); box-shadow: var(--neu-pressed); }
    .badge { position: absolute; top: 6px; right: 6px; width: 7px; height: 7px; border-radius: 50%; background: var(--duty); }
    .sheet-body { display: grid; gap: var(--s4); }
    .sheet-body section { display: grid; gap: var(--s2); }
    .sheet-body section.row { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); }
    .sheet-body h3 { font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
    .sheet-body .switch { height: 44px; }
    .done { height: 44px; width: 100%; }
    @media (hover: hover) {
      select:hover, .more:hover { border-color: var(--line-strong); }
      .more:hover { transform: translateY(-1px); }
      .more:hover ng-icon { transform: scale(1.1); }
      .more:active:hover { transform: scale(0.97); }
      .switch:hover { color: var(--ink); }
    }
  `,
})
export class FilterBarComponent {
  protected readonly store = inject(TicketsStore);
  protected readonly compareOptions = COMPARE_OPTIONS;
  protected readonly compareSegments: SegmentOption[] = COMPARE_OPTIONS.map((o) => ({ value: o.value, label: o.short }));
  /** Too narrow for everything on one row: the comparison and the switches move into the Filters sheet. */
  readonly compact = input(false);
  /** Width of the row, 0 until it is measured. The sidebar folds, so the window's width does not say. */
  readonly width = input(0);
  protected readonly phone = mediaSignal(PHONE_QUERY);
  /** Shorter comparison text and no alert count, and tighter still no scope counts, so the bar stays on one row. */
  protected readonly narrow = computed(() => this.width() < 1120);
  protected readonly tight = computed(() => !this.phone() && this.width() < (this.compact() ? 700 : 1000));
  protected readonly sheetOpen = signal(false);

  protected readonly onReports = computed(() => this.store.activeView() === 'reports');
  /** Reports always cover both datasets, whatever the URL scope says. */
  protected readonly shownScope = computed<Scope>(() => (this.onReports() ? '' : this.store.view().scope));
  protected readonly scopeLabel = computed(() => SCOPE_LABEL[this.shownScope()]);
  protected readonly scopeOptions = computed<SegmentOption[]>(() => {
    // narrow laptops drop the inline counts so the toolbar keeps one row (a phone's Filters sheet keeps them)
    const counts = this.tight() ? { all: undefined, interaction: undefined, incident: undefined } : this.store.scopeCounts();
    return [
      { value: '', label: 'All', count: counts.all },
      { value: 'interaction', label: 'Walk-ups', count: counts.interaction },
      { value: 'incident', label: 'Incidents', count: counts.incident },
    ];
  });
  /** Comparison or alerts differ from the defaults (dot on the Filters button). */
  protected readonly customised = computed(() => {
    const v = this.store.view();
    return v.compare !== 'prev' || (!this.onReports() && v.noise !== 'hide');
  });
  protected readonly summary = computed(() => {
    const v = this.store.view();
    const compare = COMPARE_OPTIONS.find((o) => o.value === v.compare)?.label ?? '';
    const alerts = v.noise === 'hide' ? 'alerts hidden' : 'alerts shown';
    return [this.scopeLabel(), compare, this.onReports() ? '' : alerts].filter(Boolean).join(', ');
  });

  protected setCompare(value: string): void {
    this.store.patch({ compare: value as Compare });
  }

  protected setScope(value: string): void {
    this.store.patch({ scope: value as Scope });
  }

  protected setNoise(noise: Noise): void {
    this.store.patch({ noise });
  }
}
