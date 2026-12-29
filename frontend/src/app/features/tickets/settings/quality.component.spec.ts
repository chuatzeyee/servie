import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { TicketsApi } from '../data/tickets-api';
import { TicketsStore } from '../state/tickets-store';
import { QualityComponent } from './quality.component';

describe('QualityComponent AI note', () => {
  function noteAfter(incomplete: boolean): string {
    const api = {
      quality: () => NEVER,
      insight: () => NEVER,
      aiCandidates: () => of({ count: 400 }),
      aiClassify: () => of({ candidates: 400, updated: 40, incomplete }),
    };
    const store = { today: signal(new Date(2026, 6, 12)), isManager: signal(true), invalidate: () => undefined };
    TestBed.configureTestingModule({
      imports: [QualityComponent],
      providers: [provideRouter([]), { provide: TicketsApi, useValue: api }, { provide: TicketsStore, useValue: store }],
    });
    const page = TestBed.createComponent(QualityComponent).componentInstance;
    page['askAi']();
    page['runAi']();
    return page['aiNote']();
  }

  it('says how many tickets the AI labelled', () => {
    expect(noteAfter(false)).toBe('AI labelled 40 of 400 tickets.');
  });

  it('says so when the AI service failed part-way', () => {
    expect(noteAfter(true)).toBe('AI labelled 40 of 400 tickets. The AI service did not answer for some of them.');
  });
});
