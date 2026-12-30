import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TicketsApi } from '../data/tickets-api';
import { PngPreviewComponent } from './png-preview.component';

/** Let the copy promise chain finish without waiting out the feedback timer. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/** Run change detection, then the object-URL effect, then render its result. */
function detect(fixture: ComponentFixture<PngPreviewComponent>): void {
  fixture.detectChanges();
  TestBed.flushEffects();
  fixture.detectChanges();
}
const png = (body: string): Blob => new Blob([body], { type: 'image/png' });

describe('PngPreviewComponent', () => {
  let saved: { blob: Blob; filename: string }[];
  let created: string[];
  let revoked: string[];

  beforeEach(() => {
    saved = [];
    created = [];
    revoked = [];
    let n = 0;
    spyOn(URL, 'createObjectURL').and.callFake(() => {
      const url = `blob:test/${++n}`;
      created.push(url);
      return url;
    });
    spyOn(URL, 'revokeObjectURL').and.callFake((url: string) => revoked.push(url));
    TestBed.configureTestingModule({
      imports: [PngPreviewComponent],
      providers: [{ provide: TicketsApi, useValue: { saveBlob: (blob: Blob, filename: string) => saved.push({ blob, filename }) } }],
    });
  });

  function render(blob: Blob | null): { fixture: ComponentFixture<PngPreviewComponent>; el: HTMLElement } {
    const fixture = TestBed.createComponent(PngPreviewComponent);
    fixture.componentRef.setInput('png', blob);
    fixture.componentRef.setInput('filename', 'it_ticket_summary_2026-07-06_2026-07-12.png');
    fixture.componentRef.setInput('alt', 'Mobile summary, Week 28: 147 tickets');
    detect(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the PNG through an object URL and revokes it when the image changes and on destroy', () => {
    const { fixture, el } = render(png('a'));
    const img = el.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:test/1');
    expect(img.alt).toBe('Mobile summary, Week 28: 147 tickets');

    fixture.componentRef.setInput('png', png('b'));
    detect(fixture);
    expect(revoked).toEqual(['blob:test/1']);
    expect((el.querySelector('img') as HTMLImageElement).getAttribute('src')).toBe('blob:test/2');

    fixture.destroy();
    expect(revoked).toEqual(['blob:test/1', 'blob:test/2']);
  });

  it('downloads the PNG under the period filename', () => {
    const blob = png('a');
    const { el } = render(blob);
    const download = Array.from(el.querySelectorAll('button')).find((b) => text(b) === 'Download PNG');
    download?.click();
    expect(saved).toEqual([{ blob, filename: 'it_ticket_summary_2026-07-06_2026-07-12.png' }]);
  });

  it('disables Download and Copy image while a newer image loads', () => {
    const { fixture, el } = render(png('old'));
    fixture.componentRef.setInput('loading', true);
    detect(fixture);
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.actions button'));
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    expect(el.querySelector('.frame')?.classList.contains('busy')).toBeTrue();
  });

  it('confirms a copied image', async () => {
    spyOn(navigator.clipboard, 'write').and.resolveTo();
    const { fixture, el } = render(png('a'));
    const copy = Array.from(el.querySelectorAll('button')).find((b) => text(b) === 'Copy image') as HTMLButtonElement;
    copy.click();
    await settle();
    fixture.detectChanges();
    expect(text(copy)).toBe('Copied');
  });

  it('points to Download when the browser cannot copy images', async () => {
    spyOn(navigator.clipboard, 'write').and.rejectWith(new DOMException('denied', 'NotAllowedError'));
    const { fixture, el } = render(png('a'));
    const copy = Array.from(el.querySelectorAll('button')).find((b) => text(b) === 'Copy image') as HTMLButtonElement;
    copy.click();
    await settle();
    fixture.detectChanges();
    expect(text(el.querySelector('[role="status"]'))).toBe("This browser can't copy the image. Use Download");
  });

  it('shows a retryable error instead of an image', () => {
    const fixture = TestBed.createComponent(PngPreviewComponent);
    fixture.componentRef.setInput('png', null);
    fixture.componentRef.setInput('error', 'Could not draw the summary image.');
    fixture.componentRef.setInput('filename', 'x.png');
    fixture.componentRef.setInput('alt', '');
    let retries = 0;
    fixture.componentInstance.retry.subscribe(() => retries++);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(text(el.querySelector('[role="alert"]'))).toContain('Could not draw the summary image.');
    (el.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    expect(retries).toBe(1);
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.actions button'));
    expect(buttons.every((b) => b.disabled)).toBeTrue();
  });
});
