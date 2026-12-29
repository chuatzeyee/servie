import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SparkPoint } from '../tickets/models';
import { WeekBarsComponent } from './week-bars.component';

const SPARK: SparkPoint[] = [
  { key: '2026-09-07', total: 500, issues: 450, enquiries: 50 },
  { key: '2026-09-14', total: 760, issues: 700, enquiries: 60 },
  { key: '2026-09-21', total: 480, issues: 430, enquiries: 50 },
  { key: '2026-09-28', total: 490, issues: 440, enquiries: 50 },
];

describe('WeekBarsComponent', () => {
  let fixture: ComponentFixture<WeekBarsComponent>;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [WeekBarsComponent] });
    fixture = TestBed.createComponent(WeekBarsComponent);
    fixture.componentRef.setInput('spark', SPARK);
    fixture.componentRef.setInput('current', '2026-09-28');
    fixture.componentRef.setInput('normal', { p10: 400, median: 500, p90: 600, status: 'within', weeks: 26 });
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  });

  function cols(): HTMLButtonElement[] {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('button.col'));
  }

  it('draws one button per week and marks the shown week', () => {
    expect(cols().length).toBe(4);
    expect(cols()[3].classList).toContain('cur');
    expect(cols()[3].getAttribute('aria-label')).toBe('Week 40, 28 Sep to 4 Oct: 490 tickets. Open in Brief');
    expect(cols()[1].getAttribute('aria-label')).toBe('Week 38, 14 to 20 Sep: 760 tickets, above the usual range. Open in Brief');
  });

  function parts(node: Element | null): string[] {
    return Array.from(node?.children ?? []).map((c) => c.textContent?.trim() ?? '');
  }

  it('labels only the first week and the shown week, with no legend or value label', () => {
    expect(parts(el.querySelector('.xl'))).toEqual(['7 Sep', 'Last week']);
    fixture.componentRef.setInput('currentLabel', 'Week 40');
    fixture.detectChanges();
    expect(el.querySelector('.xl')?.textContent).toContain('Week 40');
    expect(el.querySelector('figcaption, .key, .val')).toBeNull();
  });

  it('draws the usual range as a band on the same scale as the bars', () => {
    const band = el.querySelector<HTMLElement>('.band');
    expect(band).not.toBeNull();
    // niceMax(760) = 800: the band runs from 400 to 600 of 800
    expect(band!.style.bottom).toBe('50%');
    expect(band!.style.height).toBe('25%');
    expect(el.querySelectorAll<HTMLElement>('.bar')[1].style.height).toBe('95%');
  });

  it('says when a week was above the usual range in its tooltip', () => {
    const tips = Array.from(el.querySelectorAll('.tip')).map((t) => parts(t));
    expect(tips[1]).toEqual(['760 tickets', 'Week 38, 14 to 20 Sep', 'Above the usual range']);
    expect(tips[3]).toEqual(['490 tickets', 'Week 40, 28 Sep to 4 Oct']);
  });

  it('opens a week on click, Enter or Space (native buttons)', () => {
    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((k) => picked.push(k));
    cols()[1].click();
    expect(picked).toEqual(['2026-09-14']);
    expect(cols().every((c) => c.type === 'button')).toBeTrue();
  });
});
