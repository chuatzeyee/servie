import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Loading placeholder for the Brief. Block sizes follow the ready layout (hero and four tiles beside
 * What changed, the 403px Volume card, 530px ranking cards; two-column tiles on phones) so nothing
 * jumps when the data lands. The sweep starts after 150ms, so quick answers never flash grey.
 */
@Component({
  selector: 'app-brief-skeleton',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <div class="top">
      <div class="kpis">
        @for (n of tiles; track n) {<span class="sk tile" [class.hero]="n === 0"><i class="l"></i><i class="v"></i></span>}
      </div>
      <span class="sk panel"><i class="t"></i><i class="s"></i></span>
    </div>
    <span class="sk chart"><i class="t"></i><i class="s"></i></span>
    <div class="cards">
      <span class="sk card"><i class="t"></i><i class="s"></i></span>
      <span class="sk card"><i class="t"></i><i class="s"></i></span>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ta-gap); container: bsk / inline-size; }
    .top { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: var(--ta-gap); }
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ta-gap); }
    .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ta-gap); }
    .sk {
      display: flex; flex-direction: column; gap: 10px; padding: var(--ta-pad);
      border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
      background: linear-gradient(100deg, var(--panel) 30%, var(--raise) 50%, var(--panel) 70%) 0 0 / 300% 100%;
    }
    .tile { height: 176px; }
    .tile.hero { grid-column: span 2; height: 194px; }
    .panel { height: 100%; min-height: 380px; }
    .chart { height: 403px; }
    .card { height: 530px; }
    i { display: block; height: 12px; border-radius: 6px; background: var(--line); }
    .l { width: 72px; }
    .v { width: 96px; height: 36px; border-radius: var(--r1); }
    .t { width: 120px; height: 16px; }
    .s { width: 45%; max-width: 280px; }
    @media (prefers-reduced-motion: no-preference) {
      :host { animation: sk-in 200ms ease-out 150ms both; }
      .sk { animation: sk-sweep 1.6s var(--ease-in-out, ease-in-out) infinite; }
    }
    @keyframes sk-in { from { opacity: 0; } }
    @keyframes sk-sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
    @container bsk (max-width: 1000px) {
      .top { grid-template-columns: minmax(0, 1fr); }
      .panel { min-height: 300px; }
    }
    @container bsk (max-width: 760px) {
      .cards { grid-template-columns: minmax(0, 1fr); }
      .card + .card { display: none; }
      .chart { height: 340px; }
    }
    @container bsk (max-width: 520px) {
      .kpis { gap: 12px; }
      .tile { height: 128px; padding: 16px; }
      .tile.hero { height: 158px; }
      .panel { min-height: 420px; }
      .chart { height: 400px; }
      .card { height: 540px; }
    }
  `,
})
export class BriefSkeletonComponent {
  protected readonly tiles = [0, 1, 2, 3, 4];
}
