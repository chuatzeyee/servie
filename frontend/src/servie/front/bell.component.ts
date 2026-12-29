import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, effect, inject, input, signal, viewChild } from '@angular/core';
import { Place, Scene, openScene } from './scene';

/** From this width on the words stand beside the bell; below it the bell has a picture of its own under them (front.page.ts). */
export const BESIDE = 900;

/** Where the bell stands in a picture of this size. */
export function placeBell(width: number, height: number): Place {
  if (width < BESIDE) {
    const r = Math.min(width * 0.36, height * 0.52);
    return { x: width / 2, y: height * 0.72, r, from: 0, to: 0 };
  }
  const column = Math.min(1120, width - 40), left = (width - column) / 2, r = Math.min(300, column * 0.262);
  return { x: Math.min(left + column - r * 0.9, width - r * 1.05), y: height * 0.71, r, from: left + column * 0.42, to: left + column * 0.72 };
}

/** The desk with its bell, behind the front page's first words. It rings once when the page opens, and again when it is pressed. */
@Component({
  selector: 'servie-bell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas aria-hidden="true" [class.up]="up()"></canvas>
    @if (up() && !still) {<button type="button" aria-label="Ring the bell" (click)="scene?.ring()"></button>}
  `,
  styles: `
    :host { display: block; }
    canvas { display: block; width: 100%; height: 100%; opacity: 0; transition: opacity var(--dur-4) var(--ease-out); }
    canvas.up { opacity: 1; }
    button { position: absolute; border: 0; background: none; cursor: pointer; border-radius: 50% 50% 12px 12px; left: 22%; width: 56%; top: 34%; height: 44%; }
    @media (min-width: 900px) { button { left: auto; right: max(20px, calc(50% - 560px)); width: 480px; top: 36%; height: 40%; } }
  `,
})
export class BellComponent {
  readonly dark = input.required<boolean>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  protected readonly up = signal(false);
  protected scene: Scene | null = null;

  constructor() {
    const zone = inject(NgZone);
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
      gone = true;
      this.scene?.end();
    });
    afterNextRender(() => zone.runOutsideAngular(async () => {
      const scene = await openScene(this.canvas().nativeElement, placeBell, this.dark(), this.still).catch(() => null);
      if (gone) return scene?.end();
      if (!scene) return; // the page is whole without it
      this.scene = scene;
      scene.dress(this.dark());
      this.canvas().nativeElement.addEventListener('webglcontextlost', () => zone.run(() => this.up.set(false))); // no picture rather than a blank one
      zone.run(() => this.up.set(true));
      if (!this.still) scene.ring();
    }));
    effect(() => this.scene?.dress(this.dark()));
  }
}
