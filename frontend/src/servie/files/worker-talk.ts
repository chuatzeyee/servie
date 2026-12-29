import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

/* Talking to the readers of hosted/, which run in workers so that a large file does not hold up the page.
   They have no sign-in: whatever they need of the function, this page asks for them. */

/** What this needs of a Worker, so that a test can stand in for one. */
export type Talker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

/** A refusal in the form that the pages know from the server. */
export const refusal = (status: number, body: unknown): HttpErrorResponse => new HttpErrorResponse({ status, error: body });

const NOT_READ = 'This file could not be read here. Reload the page and try again.';

/** Sends `asked`, hands every message to `heard` until it gives the result, and ends the worker. */
function converse<T>(worker: Talker, asked: unknown, heard: (message: Record<string, unknown>, done: (result: T) => void, failed: (error: unknown) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Record<string, unknown>>) => heard(data, resolve, reject);
    worker.onerror = () => reject(refusal(400, { detail: NOT_READ }));
    worker.postMessage(asked);
  }).finally(() => worker.terminate());
}

/** hosted/knowledge-reader/worker.ts: the articles worth keeping, in parts to send. */
export const readKnowledge = (worker: Talker, file: File, today: string): Promise<unknown[]> =>
  converse(worker, { file, today }, ({ parts, problem }, done, failed) => (Array.isArray(parts) ? done(parts) : failed(refusal(400, { detail: problem }))));

/** hosted/reader/worker.ts: `asked` is { do: 'inspect', file, system } or { do: 'import', file, sent }; the
 * result is the body's data. The worker makes its calls through this page. */
export function readTickets<T>(worker: Talker, http: HttpClient, asked: object, progress: (sent: number, all: number) => void = () => undefined): Promise<T> {
  return converse<T>(worker, asked, ({ call, path, body, progress: rows, done: result }, done, failed) => {
    if (Array.isArray(rows)) progress(rows[0] as number, rows[1] as number);
    if (typeof call === 'number') {
      void answer(http, String(path), body).then((said) => worker.postMessage({ answer: call, ...said }));
    } else if (result) {
      const { status, body: said } = result as { status: number; body: { data: T } };
      if (status >= 200 && status < 300) done(said.data);
      else failed(refusal(status, said));
    }
  });
}

async function answer(http: HttpClient, path: string, body: unknown): Promise<{ status: number; body: unknown } | { failed: true }> {
  // the readers ask for the tickets' import and for nothing else
  if (!path.startsWith('/api/tickets/import/')) return { failed: true };
  try {
    const { status, body: said } = await firstValueFrom(http.post(path, body, { observe: 'response' }));
    return { status, body: said };
  } catch (error) {
    if (!(error instanceof HttpErrorResponse) || !error.status) return { failed: true };
    return { status: error.status, body: error.error };
  }
}
