import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { LoadErrorComponent } from '../explore/load-error.component';
import { SERIES_COLOR, fmtInt } from '../ui/chart-math';
import { TeamChip } from './report-model';

/** Report settings: the period (set in the filter bar), the team selection and the fixed datasets. */
@Component({
  selector: 'app-report-setup',
  standalone: true,
  imports: [NgIcon, LoadErrorComponent],
  providers: [provideIcons({ lucideCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="setup" aria-label="Report settings">
      <div class="block">
        <h2 class="label">Period</h2>
        <p class="period">
          @if (periodLines().head) {<span class="week">{{ periodLines().head }}</span>}
          <span>{{ periodLines().dates }}</span>
        </p>
        @if (compared()) {<p class="note">Compared with {{ keepTogether(compared()) }}</p>}
        <p class="note">Change it with the period picker above.</p>
      </div>

      <div class="block">
        <h2 class="label" id="report-teams">Teams</h2>
        @if (error(); as message) {
          <app-load-error class="team-error" [title]="message" [compact]="true" (retry)="retry.emit()" />
        }
        @if (chips(); as list) {
          <div class="chips" role="group" aria-labelledby="report-teams">
            <button type="button" class="chip" [attr.aria-pressed]="allSelected()" (click)="all.emit()">
              <span class="tick">@if (allSelected()) {<ng-icon name="lucideCheck" size="14" aria-hidden="true" />}</span>
              <span class="name">All teams </span>
              @if (total() !== null) {<span class="count">{{ fmt(total() ?? 0) }}</span>}
            </button>
            @for (c of list; track c.label) {
              <button type="button" class="chip" [attr.aria-pressed]="c.selected" (click)="toggle.emit(c.label)">
                <span class="tick">@if (c.selected) {<ng-icon name="lucideCheck" size="14" aria-hidden="true" />}</span>
                <span class="name">{{ c.label }} </span>
                @if (c.count !== null) {<span class="count">{{ fmt(c.count) }}</span>}
              </button>
            }
          </div>
          <p class="note">{{ teamNote() }}</p>
        } @else {
          <div class="chips" aria-hidden="true"><span class="sk"></span><span class="sk short"></span></div>
          <p class="visually-hidden" role="status">Loading teams...</p>
        }
      </div>

      <div class="block">
        <h2 class="label">Datasets</h2>
        <ul class="sets">
          <li><span class="swatch" [style.background]="colors.walkup"></span>{{ org.words().dataset_labels.interaction }}</li>
          <li><span class="swatch" [style.background]="colors.incident"></span>{{ org.words().dataset_labels.incident }}</li>
        </ul>
        <p class="note">{{ org.words().weekly_note }}</p>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .setup {
      display: flex; flex-direction: column; padding: var(--s1) var(--ta-pad);
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
    }
    .block { display: grid; gap: var(--s1); padding: var(--s4) 0; }
    .block + .block { border-top: 1px solid var(--line); }
    .label { color: var(--ink-3); font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
    .period { display: grid; margin: 2px 0 0; color: var(--ink); font-size: var(--t-h2); font-weight: 600; line-height: 1.35; }
    .week { color: var(--ink-2); font-size: var(--t-small); font-weight: 600; }
    .note { margin: 0; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    /* one team per row: long team names wrap cleanly and the counts line up */
    .chips { display: flex; flex-direction: column; gap: 2px; margin: 4px 0 2px; }
    .chip {
      display: flex; align-items: center; gap: var(--s1); min-height: 32px; padding: 4px 10px;
      border: 1px solid transparent; border-radius: var(--r1); background: transparent; text-align: left;
      color: var(--ink-2); font: inherit; font-size: var(--t-small); font-weight: 500; cursor: pointer; box-shadow: none;
      transition: background var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .chip:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .chip[aria-pressed='true'] { color: var(--ink); background: var(--duty-tint); border-color: var(--ring); box-shadow: var(--neu-latched); }
    .tick ng-icon { animation: tick-in var(--dur-2) var(--ease-key) backwards; }
    @keyframes tick-in { from { opacity: 0; transform: scale(0.4); } }
    .chip:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .tick { display: inline-flex; width: 14px; flex: none; color: var(--duty-hover); }
    .name { flex: 1; min-width: 0; line-height: 1.35; }
    .count { color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; font-variant-numeric: tabular-nums; }
    .chip[aria-pressed='true'] .count { color: var(--ink-2); }
    .team-error { margin: 4px 0 2px; }
    .sk { display: block; height: 34px; border-radius: var(--r1); background: var(--raise); }
    .sk.short { width: 60%; }
    .sets { display: grid; gap: 6px; margin: 4px 0 2px; padding: 0; list-style: none; color: var(--ink-2); font-size: var(--t-small); }
    .sets li { display: flex; align-items: center; gap: var(--s2); }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
    @media (hover: hover) { .chip:not([aria-pressed='true']):hover { color: var(--ink); background: var(--raise); } }
    @media (pointer: coarse) { .chip { min-height: 44px; } }
    /* one column layout: the setup spans the page, so teams wrap as pills */
    @container reports (max-width: 980px) {
      .setup { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: var(--s5); }
      .block:nth-child(2) { grid-column: 1 / -1; grid-row: 2; }
      .block + .block { border-top: 0; }
      .block:nth-child(2) { border-top: 1px solid var(--line); }
      .chips { flex-direction: row; flex-wrap: wrap; gap: var(--s1); }
      .chip { border-color: var(--line); border-radius: 999px; padding: 4px 12px; }
      .chip:not([aria-pressed='true']) { box-shadow: var(--neu-key); }
      @media (hover: hover) { .chip:not([aria-pressed='true']):hover { transform: translateY(-1px); } }
      .chip:not([aria-pressed='true']):active { box-shadow: var(--neu-pressed); transform: scale(0.97); }
      .chip:not([aria-pressed='true']) .tick { display: none; }
      .name { flex: none; }
    }
    @container reports (max-width: 560px) {
      .setup { grid-template-columns: minmax(0, 1fr); }
      .block:nth-child(2) { grid-row: auto; }
      .block + .block { border-top: 1px solid var(--line); }
    }
  `,
})
export class ReportSetupComponent {
  protected readonly org = inject(OrgProfileService);
  readonly period = input.required<string>();
  /** Label of the comparison period, '' when unknown. */
  readonly compared = input('');
  /** Team chips, null while the team list loads. */
  readonly chips = input.required<TeamChip[] | null>();
  /** Tickets across all teams, null while unknown. */
  readonly total = input<number | null>(null);
  /** The team list failed to load; shown inline with Retry. */
  readonly error = input<string | null>(null);
  readonly retry = output<void>();
  readonly toggle = output<string>();
  readonly all = output<void>();

  protected readonly fmt = fmtInt;
  /** "Week 40" on its own line above the dates; the dates only break at "to". */
  protected readonly periodLines = computed(() => {
    const label = this.period();
    const week = /^(Week \d+), (.+)$/.exec(label);
    return week ? { head: week[1], dates: this.keepTogether(week[2]) } : { head: '', dates: this.keepTogether(label) };
  });

  /** Non-breaking spaces and hyphens inside each date, so "4 Oct 2026" and "21-27 Sep" never split. */
  protected keepTogether(text: string): string {
    return text
      .split(' to ')
      .map((part) => part.replace(/ /g, '\u00a0').replace(/-/g, '\u2011').replace(/,\u00a0/g, ', '))
      .join(' to ');
  }
  protected readonly colors = SERIES_COLOR;
  protected readonly allSelected = computed(() => !(this.chips() ?? []).some((c) => c.selected));
  protected readonly teamNote = computed(() => {
    const picked = (this.chips() ?? []).filter((c) => c.selected).length;
    const scope = picked === 0 ? 'Every team is in the report' : `${picked} team${picked === 1 ? '' : 's'} in the report`;
    return `${scope}. Saved in this browser.`;
  });
}
