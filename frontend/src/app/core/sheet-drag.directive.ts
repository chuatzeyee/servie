import { Directive, ElementRef, NgZone, OnDestroy, OnInit, inject, output } from '@angular/core';
import { Move, follow, lastSpeed } from '../features/shared/gestures';

const DISMISS_FRACTION = 0.25; // dragged past a quarter of the sheet height
const FLICK_SPEED = 0.6; // px per ms, a fast downward flick closes too
const EDGE_SLACK = 2; // px of rounding allowed when testing whether the host meets a viewport edge

/**
 * Drag-to-dismiss for bottom sheets. Put it on the .sheet element; dragging starts only on
 * descendants marked [data-drag-handle] (the grab bar and header), so lists inside the sheet
 * keep scrolling normally. Emits (dismiss) when released far or fast enough, otherwise the
 * sheet springs back. The offset stays on the host, so the closing animation continues from
 * where the finger let go.
 *
 * The same markup is a centred dialog, a dropdown or a right-hand drawer on wider screens,
 * so a drag only starts while the host really is laid out as a bottom sheet (see isBottomSheet).
 */
@Directive({ selector: '[appSheetDrag]', standalone: true })
export class SheetDragDirective implements OnInit, OnDestroy {
  readonly dismiss = output<void>();

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private moves: Move[] = [];
  private dy = 0;
  private pointerId: number | null = null;

  private readonly down = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    // touch and pen only: a mouse never drags sheets (and desktop dialogs reuse the markup)
    if (e.pointerType === 'mouse' || e.button !== 0 || !target?.closest('[data-drag-handle]')) {
      return;
    }
    if (!this.isBottomSheet()) {
      return;
    }
    this.pointerId = e.pointerId;
    this.moves = [{ y: e.clientY, t: e.timeStamp }];
    this.dy = 0;
    this.el.nativeElement.setPointerCapture(e.pointerId);
    this.el.nativeElement.style.transition = 'none';
  };

  private readonly move = (e: PointerEvent) => {
    if (e.pointerId !== this.pointerId) {
      return;
    }
    this.moves.push({ y: e.clientY, t: e.timeStamp });
    this.dy = follow(e.clientY - this.moves[0].y);
    this.apply(this.dy);
  };

  private readonly up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointerId) {
      return;
    }
    this.pointerId = null;
    const host = this.el.nativeElement;
    const speed = lastSpeed([...this.moves, { y: this.moves[this.moves.length - 1].y, t: e.timeStamp }]);
    const far = this.dy > host.getBoundingClientRect().height * DISMISS_FRACTION;
    host.style.transition = '';
    // a cancelled touch was taken away, not let go: it never closes
    if (e.type !== 'pointercancel' && this.dy > 8 && (far || speed > FLICK_SPEED)) {
      this.zone.run(() => this.dismiss.emit());
      return;
    }
    host.style.transition = 'transform var(--dur-2) var(--ease-out)';
    this.apply(0);
  };

  ngOnInit(): void {
    const host = this.el.nativeElement;
    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerdown', this.down);
      host.addEventListener('pointermove', this.move);
      host.addEventListener('pointerup', this.up);
      host.addEventListener('pointercancel', this.up);
    });
  }

  ngOnDestroy(): void {
    const host = this.el.nativeElement;
    host.removeEventListener('pointerdown', this.down);
    host.removeEventListener('pointermove', this.move);
    host.removeEventListener('pointerup', this.up);
    host.removeEventListener('pointercancel', this.up);
  }

  /**
   * True when the host sits on the bottom edge of the viewport, untransformed, and is not a
   * drawer docked to the right edge. Centred dialogs (translate(-50%, -50%)), header dropdowns
   * and side drawers on tablets and desktops fail this, so dragging their header does nothing
   * instead of replacing their transform and making them jump.
   */
  private isBottomSheet(): boolean {
    const host = this.el.nativeElement;
    const view = host.ownerDocument.defaultView;
    if (!view) {
      return false;
    }
    const transform = view.getComputedStyle(host).transform;
    if (transform && transform !== 'none' && !new DOMMatrixReadOnly(transform).isIdentity) {
      return false;
    }
    const rect = host.getBoundingClientRect();
    const viewH = [view.innerHeight, host.ownerDocument.documentElement.clientHeight];
    const onBottom = viewH.some((h) => Math.abs(rect.bottom - h) <= EDGE_SLACK);
    const viewW = host.ownerDocument.documentElement.clientWidth;
    const sideDrawer = rect.right >= viewW - EDGE_SLACK && rect.left > EDGE_SLACK;
    return onBottom && !sideDrawer;
  }

  private apply(dy: number): void {
    const host = this.el.nativeElement;
    host.style.transform = dy ? `translateY(${dy}px)` : '';
  }
}
