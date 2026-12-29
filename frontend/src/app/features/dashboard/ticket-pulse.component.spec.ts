import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { CountUpDirective } from '../../core/count-up.directive';
import { makeInsight } from '../tickets/brief/testing';
import { HomePulseStore, WEEK_LOAD_ERROR } from './home-pulse.store';
import { TicketPulseComponent } from './ticket-pulse.component';
import { WITH_SERVICENOW } from '../../core/ticket-system.testing';

const WEEK = { from: '2026-07-06', to: '2026-07-12' };
const MONDAYS = ['2026-05-18', '2026-05-25', '2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29', '2026-07-06'];
/** Week 28 with the eight weeks around it keyed by their Mondays, as the API sends them. */
const INSIGHT = makeInsight({ spark: makeInsight().spark.map((p, i) => ({ ...p, key: MONDAYS[i] })) });

function fakeStore(): Partial<Record<keyof HomePulseStore, unknown>> {
  return {
    state: signal('ready'), insight: signal(INSIGHT), week: signal(WEEK), today: signal(new Date(2026, 6, 14)),
    refreshing: signal(false), error: signal(null), sourcesError: signal(null), errorDetail: signal(''), retry: () => undefined,
  };
}

describe('TicketPulseComponent (Editorial summary)', () => {
  let fixture: ComponentFixture<TicketPulseComponent>;
  let el: HTMLElement;

  function create(animate: boolean, overrides: Partial<Record<keyof HomePulseStore, unknown>> = {}): void {
    TestBed.configureTestingModule({
      imports: [TicketPulseComponent],
      providers: [WITH_SERVICENOW, provideRouter([]), { provide: HomePulseStore, useValue: { ...fakeStore(), ...overrides } }],
    });
    fixture = TestBed.createComponent(TicketPulseComponent);
    fixture.componentRef.setInput('animate', animate);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  const figs = (sel: string): string[] => Array.from(el.querySelectorAll(`${sel} .fig`)).map((f) => f.textContent?.trim() ?? '');

  it('sets every stat figure in the figure face: the sentence, the facts and the band caption', () => {
    create(true);
    expect(el.querySelector('h1')?.textContent?.replace(/\s+/g, ' ')).toContain('tickets last week, 25% more than the week before and within the usual range.');
    expect(figs('.sent')).toEqual(['25%']);
    expect(figs('.fact')).toEqual(['40', '33%', '60', '20%']);
    expect(figs('.cap')).toEqual(['66', '122']);
    for (const f of Array.from(el.querySelectorAll<HTMLElement>('.sent .fig, .chg .fig, .cap .fig'))) {
      const style = getComputedStyle(f);
      expect([style.fontFamily.includes('IBM Plex Mono'), style.fontWeight, style.fontVariantNumeric.includes('tabular-nums')])
        .withContext(f.textContent ?? '').toEqual([true, '600', true]);
    }
  });

  it('counts the total up on a first visit only', () => {
    create(true);
    expect(fixture.debugElement.query(By.directive(CountUpDirective))).not.toBeNull();
    expect(el.querySelector('app-week-bars')?.classList).not.toContain('calm');
  });

  it('shows the total and the bars settled when switched in or coming back', () => {
    create(false);
    expect(fixture.debugElement.query(By.directive(CountUpDirective))).toBeNull();
    expect(el.querySelector('.hero')?.textContent).toBe('100');
    expect(el.querySelector('app-week-bars')?.classList).toContain('calm');
  });

  it('says once that the week could not be loaded when the API gives no reason (a plain 500, a gateway page)', () => {
    create(true, { state: signal('error'), insight: signal(null), error: signal(`${WEEK_LOAD_ERROR}.`), errorDetail: signal('') });
    const lede = el.querySelector('.lede')!;
    expect(lede.querySelector('h1')?.textContent?.trim()).toBe(`${WEEK_LOAD_ERROR}.`);
    expect(lede.querySelector('.why')).toBeNull();
    expect(lede.textContent?.split(WEEK_LOAD_ERROR).length).toBe(2);
    expect(lede.querySelector('button')?.textContent?.trim()).toBe('Retry');
  });

  it('gives the reason under the heading when the API says more', () => {
    const why = 'Cannot reach the server. Check your connection.';
    create(true, { state: signal('error'), insight: signal(null), error: signal(why), errorDetail: signal(why) });
    expect(el.querySelector('.lede .why')?.textContent?.trim()).toBe(why);
  });
});
