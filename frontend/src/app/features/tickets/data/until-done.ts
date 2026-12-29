import { EMPTY, Observable, expand, last, scan } from 'rxjs';

/**
 * Asks again until an answer says that it is the last. Servie's function has two seconds for a request, so
 * what looks at every ticket comes in parts there; a server of one's own answers at once, with the only one.
 * Gives what `add` makes of all of them, once, at the end.
 */
export function untilDone<T>(ask: (before: T | null) => Observable<T>, more: (answer: T) => boolean, add: (sum: T, answer: T) => T): Observable<T> {
  return ask(null).pipe(
    expand((answer) => (more(answer) ? ask(answer) : EMPTY)),
    scan(add),
    last(),
  );
}
