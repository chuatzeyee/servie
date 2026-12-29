import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Observable, catchError, distinctUntilChanged, filter, map, of, switchMap, tap } from 'rxjs';
import { apiErrorMessage } from '../data/tickets-api';

export interface Loader<Q, R> {
  /** Last successful response; kept while a newer request is in flight, cleared on error. */
  data: Signal<R | null>;
  /** The query `data` answers. */
  loadedQuery: Signal<Q | null>;
  loading: Signal<boolean>;
  error: Signal<string | null>;
  /** Re-run the current query (e.g. after an error). */
  retry(): void;
}

interface Attempt<Q> {
  q: Q;
  attempt: number;
}

type Outcome<Q, R> = { query: Q; ok: true; data: R } | { query: Q; ok: false; error: string };

/**
 * Loads `fetch(query())` whenever the query changes by value. `null` pauses loading.
 * switchMap cancels stale requests, so only the latest query's answer lands.
 * Must be called in an injection context.
 */
export function createLoader<Q, R>(
  query: Signal<Q | null>,
  fetch: (q: Q) => Observable<R>,
  errorText: string,
): Loader<Q, R> {
  const data = signal<R | null>(null);
  const loadedQuery = signal<Q | null>(null);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const attempt = signal(0);
  const request = computed<Attempt<Q> | null>(() => {
    const q = query();
    return q === null ? null : { q, attempt: attempt() };
  });

  toObservable(request)
    .pipe(
      filter((r): r is Attempt<Q> => r !== null),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
      tap(() => {
        loading.set(true);
        error.set(null);
      }),
      switchMap(({ q }) =>
        fetch(q).pipe(
          map((r): Outcome<Q, R> => ({ query: q, ok: true, data: r })),
          catchError((e: unknown) => of<Outcome<Q, R>>({ query: q, ok: false, error: apiErrorMessage(e, errorText) })),
        ),
      ),
      takeUntilDestroyed(inject(DestroyRef)),
    )
    .subscribe((outcome) => {
      loading.set(false);
      loadedQuery.set(outcome.query);
      if (outcome.ok) {
        data.set(outcome.data);
      } else {
        data.set(null);
        error.set(outcome.error);
      }
    });

  return {
    data: data.asReadonly(),
    loadedQuery: loadedQuery.asReadonly(),
    loading: loading.asReadonly(),
    error: error.asReadonly(),
    retry: () => attempt.update((n) => n + 1),
  };
}
