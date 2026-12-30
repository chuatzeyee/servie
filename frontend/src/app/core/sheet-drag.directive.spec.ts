import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SheetDragDirective } from './sheet-drag.directive';

/** One host per layout the directive meets: phone bottom sheet, centred dialog, side drawer. */
@Component({
  standalone: true,
  imports: [SheetDragDirective],
  template: `
    <div class="host" [style]="layout()" appSheetDrag (dismiss)="dismissed = dismissed + 1">
      <header class="handle" data-drag-handle style="height: 40px">Title</header>
      <div class="body" style="height: 160px"></div>
    </div>
  `,
})
class HostComponent {
  readonly layout = signal('');
  dismissed = 0;
}

const BOTTOM = 'position: fixed; left: 0; right: 0; bottom: 0; height: 200px;';
const CENTRED = 'position: fixed; left: 50%; top: 50%; width: 200px; height: 200px; transform: translate(-50%, -50%);';
const SIDE = 'position: fixed; top: 0; right: 0; bottom: 0; width: 120px;';

function pointer(type: string, y: number, t?: number): PointerEvent {
  const event = new PointerEvent(type, { pointerId: 7, pointerType: 'touch', button: 0, clientX: 20, clientY: y, bubbles: true });
  return t === undefined ? event : Object.defineProperty(event, 'timeStamp', { value: t });
}

function setup(layout: string) {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.layout.set(layout);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const host = root.querySelector<HTMLElement>('.host')!;
  // synthetic pointers have no active pointer to capture
  spyOn(host, 'setPointerCapture');
  const handle = root.querySelector<HTMLElement>('.handle')!;
  const drag = (dy: number) => {
    const y = handle.getBoundingClientRect().top + 10;
    handle.dispatchEvent(pointer('pointerdown', y));
    host.dispatchEvent(pointer('pointermove', y + dy));
    return host.style.transform;
  };
  return { fixture, host, handle, drag };
}

describe('SheetDragDirective', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [HostComponent] }));

  it('follows the finger when the host is a bottom sheet', () => {
    const { drag } = setup(BOTTOM);
    expect(drag(60)).toBe('translateY(60px)');
  });

  it('dismisses a bottom sheet dragged past a quarter of its height', () => {
    const { fixture, host, drag } = setup(BOTTOM);
    drag(120);
    host.dispatchEvent(pointer('pointerup', 0));
    expect(fixture.componentInstance.dismissed).toBe(1);
  });

  it('dismisses on a flick, however long the finger was still before it', () => {
    const { fixture, host, handle } = setup(BOTTOM);
    const y = handle.getBoundingClientRect().top + 10;
    handle.dispatchEvent(pointer('pointerdown', y, 0));
    [10, 20, 30, 40].forEach((d) => host.dispatchEvent(pointer('pointermove', y + d, 500 + d)));
    host.dispatchEvent(pointer('pointerup', y + 40, 540));
    expect(fixture.componentInstance.dismissed).toBe(1);
  });

  it('springs back when the touch is cancelled, however far it was', () => {
    const { fixture, host, drag } = setup(BOTTOM);
    drag(120);
    host.dispatchEvent(pointer('pointercancel', 0));
    expect(fixture.componentInstance.dismissed).toBe(0);
    expect(host.style.transform).toBe('');
  });

  it('gives a little when pulled up, and stays', () => {
    const { fixture, host, drag } = setup(BOTTOM);
    expect(drag(-30)).toBe('translateY(-5px)');
    expect(drag(-300)).toBe('translateY(-12px)');
    host.dispatchEvent(pointer('pointerup', 0));
    expect(fixture.componentInstance.dismissed).toBe(0);
  });

  it('never drags a centred dialog, so its centring transform survives', () => {
    const { host, drag } = setup(CENTRED);
    expect(drag(60)).toBe('translate(-50%, -50%)');
    expect(host.setPointerCapture).not.toHaveBeenCalled();
  });

  it('never drags a drawer docked to the right edge', () => {
    const { host, drag } = setup(SIDE);
    expect(drag(60)).toBe('');
    expect(host.setPointerCapture).not.toHaveBeenCalled();
  });

  it('ignores mouse pointers', () => {
    const { host, handle } = setup(BOTTOM);
    const y = handle.getBoundingClientRect().top + 10;
    handle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientY: y, bubbles: true }));
    expect(host.setPointerCapture).not.toHaveBeenCalled();
  });
});
