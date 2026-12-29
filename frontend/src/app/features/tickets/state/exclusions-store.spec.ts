import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { TicketsApi } from '../data/tickets-api';
import { ExclusionsStore } from './exclusions-store';
import { TicketsStore } from './tickets-store';

describe('ExclusionsStore', () => {
  let saved: Subject<string[]>;
  let api: jasmine.SpyObj<TicketsApi>;
  let invalidate: jasmine.Spy;

  function setup(manager = true): ExclusionsStore {
    saved = new Subject<string[]>();
    api = jasmine.createSpyObj<TicketsApi>('TicketsApi', ['exclusions', 'setExclusions', 'exclusionTopics']);
    api.exclusions.and.returnValue(of(['Laptop Exchange']));
    api.setExclusions.and.returnValue(saved);
    api.exclusionTopics.and.returnValue(of([
      { label: 'Laptop Exchange', count: 40, excluded: true },
      { label: 'Email Issue', count: 30, excluded: false },
      { label: 'Updates or Patching', count: 12, excluded: false },
    ]));
    invalidate = jasmine.createSpy('invalidate');
    const tickets = { isManager: signal(manager), view: signal({ scope: '', from: '2026-10-05', to: '2026-10-11', noise: 'hide' }), invalidate };
    TestBed.configureTestingModule({
      providers: [ExclusionsStore, { provide: TicketsApi, useValue: api }, { provide: TicketsStore, useValue: tickets }],
    });
    const store = TestBed.inject(ExclusionsStore);
    store.loadTopics();
    return store;
  }

  it('lists the excluded topics first, then every other topic by tickets', () => {
    const store = setup();
    expect(store.choices().map((c) => [c.label, c.count, c.excluded])).toEqual([
      ['Laptop Exchange', 40, true],
      ['Email Issue', 30, false],
      ['Updates or Patching', 12, false],
    ]);
  });

  it('loads the light list alone for the button, and the period topics only for a picker', () => {
    const store = setup();
    expect(api.exclusionTopics).toHaveBeenCalledTimes(1);
    store.loadTopics(); // same period: no second query
    store.loadList(); // the list loads once
    expect(api.exclusionTopics).toHaveBeenCalledTimes(1);
    expect(api.exclusions).toHaveBeenCalledTimes(1);
  });

  it('ticks at once, saves the whole list and refreshes every figure', () => {
    const store = setup();
    store.toggle('Updates or Patching');
    expect(store.topics()).toEqual(['Laptop Exchange', 'Updates or Patching']);
    expect(api.setExclusions).toHaveBeenCalledWith(['Laptop Exchange', 'Updates or Patching']);
    saved.next(['Updates or Patching', 'Laptop Exchange']);
    expect(store.topics()).toEqual(['Updates or Patching', 'Laptop Exchange']);
    expect(invalidate).toHaveBeenCalled();
  });

  it('puts the tick back when the save fails, and never saves for a reader', () => {
    const store = setup();
    api.setExclusions.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    store.toggle('Laptop Exchange');
    expect(store.topics()).toEqual(['Laptop Exchange']);
    expect(store.error()).toBe('The server was busy and did not save. Try again in a moment.');
    api.setExclusions.and.returnValue(throwError(() => new HttpErrorResponse({ status: 422, error: { detail: 'Bad topic' } })));
    store.toggle('Email Issue');
    expect(store.error()).toBe('Bad topic');

    TestBed.resetTestingModule();
    const reader = setup(false);
    reader.toggle('Email Issue');
    expect(api.setExclusions).not.toHaveBeenCalled();
  });
});
