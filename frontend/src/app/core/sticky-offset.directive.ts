import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';

/**
 * Put on a sticky header inside the shell's scroll container (main.main). While the header
 * is actually sticky, its height is written to the container as --sticky-h, which the shell
 * turns into scroll-padding-top: anything scrolled into view (focus, scrollIntoView) then
 * lands below the header instead of under it. Writes 0px when the header is not sticky
 * (small screens), and removes the property on destroy.
 */
@Directive({ selector: '[appStickyOffset]', standalone: true })
export class StickyOffsetDirective implements AfterViewInit, OnDestroy {
  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private observer: ResizeObserver | null = null;
  private scroller: HTMLElement | null = null;
  private readonly onResize = () => this.update();

  ngAfterViewInit(): void {
    this.scroller = this.el.nativeElement.closest('main');
    if (!this.scroller) {
      return;
    }
    this.zone.runOutsideAngular(() => {
      if (typeof ResizeObserver === 'function') {
        this.observer = new ResizeObserver(this.onResize);
        this.observer.observe(this.el.nativeElement);
      }
      window.addEventListener('resize', this.onResize, { passive: true });
    });
    this.update();
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    window.removeEventListener('resize', this.onResize);
    this.scroller?.style.removeProperty('--sticky-h');
  }

  private update(): void {
    const host = this.el.nativeElement;
    const sticky = getComputedStyle(host).position === 'sticky';
    const h = sticky ? Math.ceil(host.getBoundingClientRect().height) : 0;
    this.scroller?.style.setProperty('--sticky-h', `${h}px`);
  }
}
