import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { StocktakeSession } from '../../core/models';
import { StocktakeCountComponent } from './stocktake-count.component';
import { StocktakeOverviewComponent } from './stocktake-overview.component';
import { StocktakeResultComponent } from './stocktake-result.component';

/** Stocktake: the page that a count is run from, the counting screen, and a count's result over the page. */
@Component({
  selector: 'app-stocktake',
  standalone: true,
  imports: [StocktakeCountComponent, StocktakeOverviewComponent, StocktakeResultComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (session(); as s) {
      <app-stocktake-count [session]="s" (leave)="session.set(null)" (finished)="finish($event)" />
    } @else {
      <app-stocktake-overview (begin)="open($event)" (result)="result.set($event)" />
    }
    @if (result(); as r) {
      <app-stocktake-result [session]="r" (close)="result.set(null)" (begin)="open($event)" />
    }
  `,
  styles: ':host { display: block; }',
})
export class StocktakeComponent {
  readonly session = signal<StocktakeSession | null>(null);
  readonly result = signal<StocktakeSession | null>(null);

  open(s: StocktakeSession): void {
    this.result.set(null);
    this.session.set(s);
  }

  /** The overview reads everything again when it is shown, and the result opens over it. */
  finish(s: StocktakeSession): void {
    this.session.set(null);
    this.result.set(s);
  }
}
