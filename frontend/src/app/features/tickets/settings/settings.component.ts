import { ChangeDetectionStrategy, Component, ElementRef, Injector, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDatabase, lucideGauge, lucideListFilter } from '@ng-icons/lucide';
import { QualityComponent } from './quality.component';
import { ExcludedTopicsComponent } from './excluded-topics.component';
import { RulesComponent } from './rules.component';
import { SourcesComponent } from './sources.component';
import { trackStickyTop } from './sticky-top';

export type SettingsSection = 'sources' | 'rules' | 'quality';

interface SectionLink {
  key: SettingsSection;
  label: string;
  short: string;
  hint: string;
  icon: string;
}

const SECTIONS: readonly SectionLink[] = [
  { key: 'sources', label: 'Data sources', short: 'Sources', hint: 'Uploads, coverage, files', icon: 'lucideDatabase' },
  { key: 'rules', label: 'Classification rules', short: 'Rules', hint: 'How tickets get their topic', icon: 'lucideListFilter' },
  { key: 'quality', label: 'Data quality', short: 'Quality', hint: 'Unmatched tickets, AI assist', icon: 'lucideGauge' },
];
/** Survives switching sections and reloads within the tab, so unapplied rule edits are not forgotten. */
const PENDING_KEY = 'ta.rulesPending';

export function sectionFrom(value: string | null): SettingsSection {
  return SECTIONS.find((s) => s.key === value)?.key ?? 'sources';
}

function readPending(): boolean {
  try {
    return sessionStorage.getItem(PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

/** Ticket Analyser settings: section nav (`?section=sources|rules|quality`) and the chosen section. */
@Component({
  selector: 'app-tickets-settings',
  standalone: true,
  imports: [RouterLink, NgIcon, ExcludedTopicsComponent, QualityComponent, RulesComponent, SourcesComponent],
  providers: [provideIcons({ lucideDatabase, lucideGauge, lucideListFilter })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="settings">
      <nav class="nav" aria-label="Settings sections">
        <p class="title">Settings</p>
        <div class="track" [style.--idx]="index()">
          <span class="thumb" aria-hidden="true"></span>
          <ul>
            @for (s of sections; track s.key) {
              <li>
                <a [routerLink]="[]" [queryParams]="{ section: s.key, new: null, label: null, pattern: null }" queryParamsHandling="merge"
                  [attr.aria-current]="section() === s.key ? 'page' : null">
                  <span class="ico">
                    <ng-icon [name]="s.icon" size="18" aria-hidden="true" />
                    @if (s.key === 'rules' && rulesPending()) {<span class="dot" title="Rule changes not applied yet"><span class="visually-hidden">(changes not applied)</span></span>}
                  </span>
                  <span class="text">
                    <span class="label"><span class="long">{{ s.label }}</span><span class="short">{{ s.short }}</span></span>
                    <span class="hint">{{ s.hint }}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
        </div>
      </nav>
      <div class="body">
        @switch (section()) {
          @case ('sources') {<app-settings-sources />}
          @case ('rules') {<app-excluded-topics /><app-settings-rules [(pending)]="rulesPending" />}
          @case ('quality') {<app-settings-quality />}
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .settings { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: var(--s5); align-items: start; }
    .nav { position: sticky; top: calc(var(--sticky-top, 0px) + var(--s4)); display: flex; flex-direction: column; gap: var(--s3); }
    .title { margin: 0; padding: 0 var(--s3); color: var(--ink-3); font-size: var(--t-label); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; }
    .track { position: relative; }
    ul { display: grid; grid-auto-rows: 1fr; gap: 2px; margin: 0; padding: 0; list-style: none; }
    /* one pill that glides to the chosen section */
    .thumb {
      position: absolute; top: 0; left: 0; right: 0; height: calc((100% - 4px) / 3); border-radius: var(--r2);
      background: var(--raise); box-shadow: var(--neu-key), inset 0 0 0 1px var(--line);
      transform: translateY(calc(var(--idx, 0) * (100% + 2px)));
      transition: transform var(--dur-3, 420ms) var(--ease-out, ease-out);
    }
    a {
      position: relative; z-index: 1; display: flex; align-items: center; gap: var(--s3); height: 100%; padding: 10px var(--s3);
      border-radius: var(--r2); color: var(--ink-2);
      transition: color var(--dur-2) var(--ease-out), background var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    a:active:not([aria-current='page']) { transform: scale(0.97); transition-duration: 60ms; }
    a[aria-current='page'] { color: var(--ink); }
    a[aria-current='page'] ng-icon { color: var(--duty-hover); }
    a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (hover: hover) {
      a:not([aria-current='page']):hover { color: var(--ink); background: color-mix(in srgb, var(--raise) 50%, transparent); }
      a:not([aria-current='page']):hover ng-icon { transform: scale(1.1); }
    }
    ng-icon { flex: none; color: var(--ink-3); transition: color var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-key); }
    .text { display: flex; flex-direction: column; min-width: 0; }
    .label { font-size: var(--t-body); font-weight: 600; line-height: 1.3; white-space: nowrap; }
    .short { display: none; }
    .hint { color: var(--ink-3); font-size: 12.5px; line-height: 1.35; }
    .ico { position: relative; display: inline-flex; flex: none; }
    .dot { position: absolute; top: -3px; right: -4px; width: 8px; height: 8px; border-radius: 999px; background: var(--duty); }
    .body { display: flex; flex-direction: column; gap: var(--ta-gap); min-width: 0; }
    @media (max-width: 1600px) {
      .settings { grid-template-columns: 196px minmax(0, 1fr); gap: var(--s4); }
      .hint { display: none; }
    }
    /* tablets and phones: the three sections become one segmented control above the content */
    @media (max-width: 1280px) {
      .settings { grid-template-columns: minmax(0, 1fr); gap: var(--s4); }
      .nav { position: static; }
      .title { display: none; }
      .track { padding: 3px; border: 1px solid var(--line); border-radius: var(--r3); background: var(--inset); box-shadow: var(--neu-inset); }
      ul { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-rows: auto; }
      .thumb {
        top: 3px; bottom: 3px; left: 3px; right: auto; height: auto; width: calc((100% - 10px) / 3); border-radius: var(--r2);
        transform: translateX(calc(var(--idx, 0) * (100% + 2px)));
      }
      a { justify-content: center; min-height: 44px; padding: 8px var(--s2); }
      .text { flex-direction: row; }
    }
    @media (max-width: 600px) {
      a { flex-direction: column; gap: 4px; min-height: 56px; padding: 8px 4px; }
      .label { font-size: var(--t-small); }
      .long { display: none; }
      .short { display: inline; }
    }
  `,
})
export class SettingsComponent {
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  protected readonly sections = SECTIONS;
  protected readonly section = computed(() => sectionFrom(this.params()?.get('section') ?? null));
  protected readonly index = computed(() => SECTIONS.findIndex((s) => s.key === this.section()));
  protected readonly rulesPending = signal(readPending());

  constructor() {
    trackStickyTop(inject(ElementRef).nativeElement as HTMLElement, inject(Injector));
    effect(() => {
      const pending = this.rulesPending();
      try {
        if (pending) sessionStorage.setItem(PENDING_KEY, '1');
        else sessionStorage.removeItem(PENDING_KEY);
      } catch {
        // storage unavailable (private mode): the flag simply lasts for this page
      }
    });
  }
}
