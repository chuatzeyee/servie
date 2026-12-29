import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { makeInsight, rank } from '../tickets/brief/testing';
import { Finding } from '../tickets/models';
import { ChangedListComponent } from './changed-list.component';
import { HomePulseStore } from './home-pulse.store';

const finding = (kind: Finding['kind'], topic: string): Finding =>
  ({ id: `${kind}:${topic}`, kind, severity: 'notable', text: `${topic} moved`, filter: { topic } });

const INSIGHT = makeInsight({
  topics: [rank('Account or Password', 200, { share: 40 }), rank('Email Issue', 20, { prev: 5 }), rank('Access Rights', 4, { prev: 0 })],
  findings: [finding('riser', 'Email Issue'), finding('new', 'Access Rights'), finding('concentration', 'Account or Password')],
});

describe('ChangedListComponent (Editorial What changed)', () => {
  let fixture: ComponentFixture<ChangedListComponent>;
  let el: HTMLElement;

  function create(animate = true): void {
    TestBed.configureTestingModule({
      imports: [ChangedListComponent],
      providers: [
        provideRouter([]),
        { provide: HomePulseStore, useValue: { insight: signal(INSIGHT), week: signal({ from: '2026-07-06', to: '2026-07-12' }), refreshing: signal(false) } },
      ],
    });
    fixture = TestBed.createComponent(ChangedListComponent);
    fixture.componentRef.setInput('animate', animate);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  it('lists each change with its count and a note whose figure is set in the figure face', () => {
    create();
    const rows = Array.from(el.querySelectorAll('a.row'));
    expect(rows.map((r) => [r.querySelector('.r-label')?.textContent, r.querySelector('.r-n')?.textContent, r.querySelector('.r-note')?.textContent]))
      .toEqual([['Email Issue', '20', 'up from 5'], ['Access Rights', '4', 'new this week'], ['Account or Password', '200', '40% of tickets']]);
    const noteFigs = Array.from(el.querySelectorAll<HTMLElement>('.r-note .fig'));
    expect(noteFigs.map((f) => f.textContent)).toEqual(['5', '40%']);
    for (const f of [...noteFigs, ...Array.from(el.querySelectorAll<HTMLElement>('.r-n'))]) {
      const style = getComputedStyle(f);
      expect([style.fontFamily.includes('IBM Plex Mono'), style.fontWeight]).withContext(f.textContent ?? '').toEqual([true, '600']);
    }
  });

  it('fades its rows in on a first visit only', () => {
    create(true);
    expect(el.classList).not.toContain('calm');
    TestBed.resetTestingModule();
    create(false);
    expect(el.classList).toContain('calm');
  });
});
