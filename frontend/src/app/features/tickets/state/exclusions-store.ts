import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { PeriodQuery } from '../models';
import { TicketsStore } from './tickets-store';

export interface TopicChoice {
  label: string;
  count: number; // tickets in the shown period (0 for an excluded topic with none this period)
  excluded: boolean;
}

/**
 * The excluded topics, one list for the whole Ticket Analyser: the filter bar's picker (Brief,
 * Explore, Trends) and Settings show and change the same list, so a topic ticked in one is
 * ticked in the other. Saving refreshes every figure, as an upload does.
 *
 * Reads are kept light: the list itself is tiny; the period's topics are fetched only while a
 * picker is shown (one cached, one-column query), since reads can hold up saves.
 */
@Injectable()
export class ExclusionsStore {
  private readonly api = inject(TicketsApi);
  private readonly tickets = inject(TicketsStore);

  readonly topics = signal<string[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly canEdit = this.tickets.isManager;
  /** Topics of the shown period with their tickets (alerts left out by the server). */
  private readonly period = signal<TopicChoice[]>([]);
  private listed = false;
  private periodKey = '';

  /** Excluded topics first, then the rest by tickets this period, biggest first. */
  readonly choices = computed<TopicChoice[]>(() => {
    const excluded = new Set(this.topics());
    const count = new Map(this.period().map((t) => [t.label, t.count]));
    const chosen = [...excluded].map((label) => ({ label, count: count.get(label) ?? 0, excluded: true }));
    const rest = this.period().filter((t) => !excluded.has(t.label)).map((t) => ({ ...t, excluded: false }));
    return [...chosen.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)), ...rest];
  });

  /** The list itself, once (the Excluded button's count). */
  loadList(): void {
    if (this.listed) return;
    this.listed = true;
    this.api.exclusions().subscribe({
      next: (t) => this.topics.set(t),
      error: (e) => {
        this.listed = false;
        this.error.set(apiErrorMessage(e, 'Could not load the excluded topics.'));
      },
    });
  }

  /** The topics of the period now shown, for a picker on screen (again whenever the period changes). */
  loadTopics(): void {
    this.loadList();
    const v = this.tickets.view();
    const q: PeriodQuery = { scope: v.scope, date_from: v.from, date_to: v.to };
    const key = JSON.stringify(q);
    if (key === this.periodKey) return;
    this.periodKey = key;
    this.api.exclusionTopics(q).subscribe({
      next: (rows) => this.period.set(rows),
      error: () => (this.periodKey = ''), // try again next time a picker shows
    });
  }

  toggle(topic: string): void {
    const now = this.topics();
    this.save(now.includes(topic) ? now.filter((t) => t !== topic) : [...now, topic]);
  }

  private save(next: string[]): void {
    if (!this.canEdit() || this.busy()) return;
    const before = this.topics();
    this.topics.set(next); // ticks at once; put back if the save fails
    this.busy.set(true);
    this.error.set('');
    this.api.setExclusions(next).subscribe({
      next: (saved) => {
        this.topics.set(saved);
        this.busy.set(false);
        this.tickets.invalidate(); // every view recomputes without (or with) the topic
      },
      error: (e: unknown) => {
        this.topics.set(before);
        this.busy.set(false);
        const busy = e instanceof HttpErrorResponse && e.status >= 500;
        this.error.set(busy ? 'The server was busy and did not save. Try again in a moment.' : apiErrorMessage(e, 'Could not save the excluded topics.'));
      },
    });
  }
}
