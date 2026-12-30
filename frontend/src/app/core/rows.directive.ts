import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';
import { still } from './last-input';

const MOST = 60; // rows; a longer list is not measured
const FEW = 2; // rows that come or go; more is a filter or a refresh
// composite: a row that is still on its way goes on from where it is
const MOVE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', composite: 'add' }; // --ease-out

/** On the element whose children are the rows: when one comes, goes or changes its height, the others glide to their new
 *  places. What goes is gone at once, and what comes fades in. */
@Directive({ selector: '[appRows]', standalone: true })
export class RowsDirective implements AfterViewInit, OnDestroy {
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private tops: ReadonlyMap<HTMLElement, number> = new Map();
  private width = 0;
  private observer?: ResizeObserver;

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.observer = new ResizeObserver(() => this.settle());
      this.observer.observe(this.host);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  /** After layout and before the paint, so no frame shows the jump. */
  private settle(): void {
    const rows = Array.from(this.host.children) as HTMLElement[];
    const before = this.tops, width = this.host.clientWidth, sameWidth = width === this.width;
    const start = rows[0]?.offsetParent === this.host ? 0 : this.host.offsetTop; // the list itself may have moved
    this.tops = new Map(rows.length > MOST ? [] : rows.map((row) => [row, row.offsetTop - start]));
    this.width = width;
    const kept = rows.filter((row) => before.has(row));
    const changed = rows.length + before.size - 2 * kept.length;
    if (!sameWidth || !kept.length || !this.tops.size || changed > FEW || still()) return;
    for (const row of rows) {
      const from = before.get(row), by = (from ?? 0) - this.tops.get(row)!;
      if (from === undefined) row.animate([{ opacity: 0 }, { opacity: 1 }], { ...MOVE, composite: 'replace' });
      else if (by) row.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], MOVE);
    }
  }
}
