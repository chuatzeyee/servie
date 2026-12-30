import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideAnimations } from '@angular/platform-browser/animations';
import { SHEET_LEAVE } from './sheet-leave';

@Component({
  selector: 'app-some-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  template: `<div class="scrim"></div><div class="sheet" style="--leave: translateX(24px)">Sheet</div>`,
})
class SomeSheetComponent {}

@Component({ standalone: true, imports: [SomeSheetComponent], template: `@if (open()) { <app-some-sheet /> }` })
class HostComponent {
  readonly open = signal(true);
}

describe('SHEET_LEAVE', () => {
  const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

  function close(): () => HTMLElement | null {
    TestBed.configureTestingModule({ providers: [provideAnimations()] });
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    f.componentInstance.open.set(false);
    f.detectChanges();
    return () => (f.nativeElement as HTMLElement).querySelector('.sheet');
  }

  afterEach(() => dispatchEvent(new PointerEvent('pointerdown')));

  it('lets a sheet leave, and out of the way of a click meanwhile', async () => {
    dispatchEvent(new PointerEvent('pointerdown'));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return pending('this browser asks for less motion');
    const sheet = close();
    await after(50);
    expect(sheet()).not.toBeNull();
    expect(getComputedStyle(sheet()!).pointerEvents).toBe('none');
    await after(250);
    expect(sheet()).toBeNull();
  });

  it('takes it away at once after a key', async () => {
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const sheet = close();
    await after(0);
    expect(sheet()).toBeNull();
  });
});
