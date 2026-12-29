import { ApplicationRef, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER } from 'rxjs';
import { TicketsApi } from '../data/tickets-api';
import { Insight, Scope, Sources } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { DeckComponent } from './deck.component';
import { insight } from './deck-fixtures';

/** The store surface the deck reads; the drill's own requests never answer, which these specs do not need. */
class FakeStore {
  readonly overview = signal<Insight | null>(insight());
  readonly overviewLoading = signal(false);
  readonly overviewError = signal<string | null>(null);
  readonly rangeLabel = signal('Week 28, 6-12 Jul 2026');
  readonly view = signal({ scope: '' as Scope, from: '2026-07-06', to: '2026-07-12', compare: 'prev', noise: 'hide' });
  readonly noiseCount = signal<number | null>(null);
  readonly preset = signal('custom');
  readonly today = signal(new Date(2026, 9, 3));
  readonly fyMonth = signal(4);
  readonly dataThrough = signal<string | null>('2026-07-13');
  readonly sources = signal<Sources | null>(null);
  patch(): void {}
  setRange(): void {}
  retry(): void {}
}

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('DeckComponent drill navigation', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DeckComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: TicketsStore, useValue: new FakeStore() },
        { provide: TicketsApi, useValue: { insight: () => NEVER, rows: () => NEVER } },
      ],
    });
  });

  function render() {
    const fixture = TestBed.createComponent(DeckComponent);
    const el = fixture.nativeElement as HTMLElement;
    const refresh = () => {
      fixture.detectChanges();
      TestBed.inject(ApplicationRef).tick();
    };
    const key = (k: string) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      refresh();
    };
    const counter = () => text(el.querySelector('footer .n'));
    const drillOpen = () => el.querySelector('app-deck-drill') !== null;
    const bar = (label: string) => el.querySelector<HTMLButtonElement>(`app-deck-slide:not(.ghost) button.row[aria-label^="${label}"]`);
    const drillFrom = (label: string) => {
      const b = bar(label);
      expect(b).withContext(`bar ${label}`).not.toBeNull();
      b?.focus();
      b?.click();
      refresh();
      expect(drillOpen()).toBeTrue();
    };
    refresh();
    return { fixture, el, refresh, key, counter, drillOpen, bar, drillFrom };
  }

  it('is titled with the short name of the organisation', () => {
    expect(text(render().el)).toContain('IT Ticket Analyser');
  });

  it('a number key in a drill closes it and shows that slide', () => {
    const d = render();
    d.key('5');
    expect(d.counter()).toBe('5 / 9');
    d.drillFrom('Email Issue');
    d.key('3');
    expect(d.drillOpen()).toBeFalse();
    expect(d.counter()).toBe('3 / 9');
    expect(d.el.querySelector('app-deck-slide')).not.toBeNull();
  });

  it('Home and End in a drill close it and move', () => {
    const d = render();
    d.key('5');
    d.drillFrom('Email Issue');
    d.key('End');
    expect(d.drillOpen()).toBeFalse();
    expect(d.counter()).toBe('9 / 9');
    d.key('5');
    d.drillFrom('Email Issue');
    d.key('Home');
    expect(d.drillOpen()).toBeFalse();
    expect(d.counter()).toBe('1 / 9');
  });

  it('a progress segment clicked in a drill closes it and shows that slide', () => {
    const d = render();
    d.key('5');
    d.drillFrom('Email Issue');
    const segs = d.el.querySelectorAll<HTMLButtonElement>('app-deck-chrome .seg');
    segs[6].click();
    d.refresh();
    expect(d.drillOpen()).toBeFalse();
    expect(d.counter()).toBe('7 / 9');
  });

  it("the drilled slide's own number acts as Back and returns focus to the bar", () => {
    const d = render();
    d.key('5');
    d.drillFrom('Authenticator or MFA');
    d.key('5');
    expect(d.drillOpen()).toBeFalse();
    expect(d.counter()).toBe('5 / 9');
    expect(document.activeElement).toBe(d.bar('Authenticator or MFA'));
  });

  it('keeps the Families grouping and focus after returning from a family drill', () => {
    const d = render();
    d.key('5');
    const families = Array.from(d.el.querySelectorAll<HTMLButtonElement>('tk-segmented button')).find(
      (b) => text(b) === 'Families',
    );
    families?.click();
    d.refresh();
    d.drillFrom('Accounts & Access');
    d.key('Escape');
    expect(d.drillOpen()).toBeFalse();
    const pressed = d.el.querySelector('tk-segmented button[aria-pressed="true"]');
    expect(text(pressed)).toBe('Families');
    expect(d.bar('Accounts & Access')).not.toBeNull();
    expect(document.activeElement).toBe(d.bar('Accounts & Access'));
  });
});
