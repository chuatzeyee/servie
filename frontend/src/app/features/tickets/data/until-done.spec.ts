import { Observable, of, throwError } from 'rxjs';
import { untilDone } from './until-done';

interface Part { count: number; next: number | null }

describe('untilDone', () => {
  const run = (parts: (Part | Error)[]): { asked: (Part | null)[]; got: Part[]; failed: unknown[] } => {
    const asked: (Part | null)[] = [], got: Part[] = [], failed: unknown[] = [];
    const ask = (before: Part | null): Observable<Part> => {
      asked.push(before);
      const part = parts[asked.length - 1];
      return part instanceof Error ? throwError(() => part) : of(part);
    };
    untilDone(ask, ({ next }) => next !== null, (sum, { count, next }) => ({ count: sum.count + count, next }))
      .subscribe({ next: (sum) => got.push(sum), error: (e: unknown) => failed.push(e) });
    return { asked, got, failed };
  };

  it('asks once when the first answer is the last', () => {
    expect(run([{ count: 3, next: null }])).toEqual({ asked: [null], got: [{ count: 3, next: null }], failed: [] });
  });

  it('goes on from each answer, and gives the sum once', () => {
    const { asked, got } = run([{ count: 3, next: 7 }, { count: 4, next: 9 }, { count: 5, next: null }]);
    expect(asked.map((before) => before?.next ?? null)).toEqual([null, 7, 9]);
    expect(got).toEqual([{ count: 12, next: null }]);
  });

  it('fails with the answer that failed, and gives no half of a sum', () => {
    const problem = new Error('no');
    expect(run([{ count: 3, next: 7 }, problem])).toEqual(jasmine.objectContaining({ got: [], failed: [problem] }));
  });
});
