import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SheetComponent } from './sheet.component';

@Component({
  standalone: true,
  imports: [SheetComponent],
  template: `<tk-sheet [open]="open()" title="Filters" (closed)="open.set(false)"><p style="height: 300px">Body</p></tk-sheet>`,
})
class HostComponent {
  readonly open = signal(true);
}

describe('SheetComponent', () => {
  const panel = () => document.querySelector<HTMLElement>('.tk-sheet-panel')!;

  function drag(end: 'pointerup' | 'pointercancel') {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    f.detectChanges();
    const header = panel().querySelector('header')!;
    spyOn(header, 'setPointerCapture'); // synthetic pointers have no active pointer to capture
    [['pointerdown', 0], ['pointermove', 150], [end, 150]].forEach(([type, y]) =>
      header.dispatchEvent(new PointerEvent(type as string, { pointerId: 7, pointerType: 'touch', clientY: y as number, bubbles: true })));
    f.detectChanges();
    f.detectChanges(); // what is open or closed is taken over in an effect of the first
    return f;
  }

  it('leaves from where the finger let go', () => {
    const f = drag('pointerup');
    expect(f.componentInstance.open()).toBeFalse();
    expect(panel().classList).toContain('out');
    expect(panel().style.transform).toBe('translateY(150px)');
  });

  it('springs back when the touch is cancelled', () => {
    const f = drag('pointercancel');
    expect(f.componentInstance.open()).toBeTrue();
    expect(panel().style.transform).toBe('');
  });
});
