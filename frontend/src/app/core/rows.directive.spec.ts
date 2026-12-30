import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RowsDirective } from './rows.directive';

@Component({
  standalone: true,
  imports: [RowsDirective],
  template: `<div [style.height.px]="above()"></div><ul appRows style="margin: 0; padding: 0; width: 200px">@for (n of rows(); track n) {<li style="height: 30px">{{ n }}</li>}</ul>`,
})
class ListComponent {
  readonly rows = signal([1, 2, 3, 4]);
  readonly above = signal(0);
}

describe('RowsDirective', () => {
  const painted = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

  async function open() {
    dispatchEvent(new Event('pointerdown')); // the mouse was used last
    const f = TestBed.createComponent(ListComponent);
    document.body.append(f.nativeElement);
    f.detectChanges();
    await painted();
    const moving = () => Array.from((f.nativeElement as HTMLElement).querySelectorAll('li'), (row) => row.getAnimations());
    const show = async (rows: number[], above = 0) => {
      f.componentInstance.rows.set(rows);
      f.componentInstance.above.set(above);
      f.detectChanges();
      await painted();
    };
    return { f, moving, show };
  }
  const starts = (all: Animation[][]) => all.map((row) => row.map((a) => (a.effect as KeyframeEffect).getKeyframes()[0]));

  it('is still on the first fill', async () => {
    const { f, moving } = await open();
    expect(moving().flat()).toEqual([]);
    f.nativeElement.remove();
  });

  it('lets the rows below a removed one glide up from where they were', async () => {
    const { f, moving, show } = await open();
    await show([1, 3, 4], 50); // the list itself has moved as well, which is no reason to glide further
    expect(moving().map((all) => all.length)).toEqual([0, 1, 1]);
    expect(starts(moving())[1][0]['transform']).toBe('translateY(30px)');
    expect(moving()[1][0].effect!.getTiming().duration).toBe(200);
    f.nativeElement.remove();
  });

  it('fades a new row in, and makes room for it', async () => {
    const { f, moving, show } = await open();
    await show([9, 1, 2, 3, 4]);
    expect(starts(moving()).map(([frame]) => frame['opacity'] ?? frame['transform'])).toEqual(['0', ...Array(4).fill('translateY(-30px)')]);
    f.nativeElement.remove();
  });

  it('does nothing when more than two rows change, or after a key press', async () => {
    const { f, moving, show } = await open();
    await show([4]);
    expect(moving().flat()).toEqual([]);
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await show([4, 5]);
    expect(moving().flat()).toEqual([]);
    dispatchEvent(new Event('pointerdown'));
    f.nativeElement.remove();
  });
});
