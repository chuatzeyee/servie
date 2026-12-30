import { HttpClient, HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { sendKnowledge } from './send-parts';
import { Talker, readKnowledge, readTickets } from './worker-talk';

const settle = () => new Promise((resolve) => setTimeout(resolve));
const FILE = new File(['x'], 'kb.xml');

/** A worker that the test speaks for. */
class Pretended implements Talker {
  onmessage: Talker['onmessage'] = null;
  onerror: Talker['onerror'] = null;
  readonly heard: unknown[] = [];
  readonly terminate = jasmine.createSpy('terminate');
  postMessage(message: unknown): void {
    this.heard.push(message);
  }
  say(data: unknown): void {
    this.onmessage!.call(this as unknown as Worker, { data } as MessageEvent);
  }
}

async function refusedWith(work: Promise<unknown>): Promise<[number, unknown]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof HttpErrorResponse) return [error.status, (error.error as { detail: unknown }).detail];
  }
  throw new Error('It was not refused');
}

describe('files that are read in the browser', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let worker: Pretended;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
    worker = new Pretended();
  });
  afterEach(() => http.verify());

  it('gives the parts of a knowledge base, or the reader\'s refusal in the server\'s form', async () => {
    const reading = readKnowledge(worker, FILE, '2026-12-28');
    expect(worker.heard).toEqual([{ file: FILE, today: '2026-12-28' }]);
    worker.say({ parts: [1, 2] });
    expect(await reading).toEqual([1, 2]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    const refused = refusedWith(readKnowledge(worker, FILE, '2026-12-28'));
    worker.say({ problem: 'This file is over 30 MB. Export fewer articles and try again' });
    expect(await refused).toEqual([400, 'This file is over 30 MB. Export fewer articles and try again']);
  });

  it('ends a worker that breaks, and says so', async () => {
    const reading = refusedWith(readKnowledge(worker, FILE, '2026-12-28'));
    worker.onerror!.call(worker as unknown as AbstractWorker & Worker, new ErrorEvent('error'));
    expect((await reading)[1]).toContain('Servie couldn\'t read this file.');
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('sends the parts in turn, waits when it is asked to, and gives the last answer', async () => {
    const waited: number[] = [];
    const sending = sendKnowledge(client, [{ part: 1 }, { part: 2 }], false, (ms) => (waited.push(ms), Promise.resolve()));
    const first = http.expectOne('/api/chatbot/kb');
    const form = first.request.body as FormData;
    expect((form.get('file') as File).name).toBe('knowledge.json');
    expect(await (form.get('file') as File).text()).toBe('{"part":1}');
    expect(form.get('open_to_all')).toBe('false');
    first.flush({ data: { received: 1, of: 2 } });
    await settle();
    http.expectOne('/api/chatbot/kb').flush({ error: 'Rate limit exceeded' }, { status: 429, statusText: 'Slow down' });
    await settle();
    http.expectOne('/api/chatbot/kb').flush({ data: { kept: 3, dropped: { expired: 1 } } });
    expect(await sending).toEqual({ kept: 3, dropped: { expired: 1 } });
    expect(waited).toEqual([15_000]);
  });

  it('stops at the first part that is refused', async () => {
    const sending = refusedWith(sendKnowledge(client, [{ part: 1 }, { part: 2 }], null));
    http.expectOne('/api/chatbot/kb').flush({ detail: 'No' }, { status: 422, statusText: 'No' });
    expect(await sending).toEqual([422, 'No']);
  });

  it('makes the calls of the ticket reader, and of no other address', async () => {
    const reading = readTickets<{ rows: number }>(worker, client, { do: 'import', file: FILE, sent: {} });
    worker.say({ call: 1, path: '/api/tickets/import/start', body: { id: 'x' } });
    const start = http.expectOne('/api/tickets/import/start');
    expect(start.request.body).toEqual({ id: 'x' });
    start.flush({ data: 1 });
    await settle();
    worker.say({ progress: [1, 2] });
    worker.say({ call: 2, path: '/api/tickets/import/x/parts/0', body: {} });
    http.expectOne('/api/tickets/import/x/parts/0').flush({ detail: 'Full' }, { status: 409, statusText: 'No' });
    await settle();
    worker.say({ call: 3, path: '/api/tickets/import/x/parts/0', body: {} });
    http.expectOne('/api/tickets/import/x/parts/0').error(new ProgressEvent('error'));
    await settle();
    worker.say({ call: 4, path: '/api/organisations/delete', body: {} });
    await settle();
    expect(worker.heard.slice(1)).toEqual([
      { answer: 1, status: 200, body: { data: 1 } }, { answer: 2, status: 409, body: { detail: 'Full' } }, { answer: 3, failed: true }, { answer: 4, failed: true },
    ]);
    worker.say({ done: { status: 201, body: { data: { rows: 2 } } } });
    expect(await reading).toEqual({ rows: 2 });
  });

  it('gives a refusal of the ticket reader as the server\'s', async () => {
    const reading = refusedWith(readTickets(worker, client, { do: 'inspect', file: FILE, system: 'other' }));
    worker.say({ done: { status: 400, body: { detail: 'Choose an .xlsx or .csv export' } } });
    expect(await reading).toEqual([400, 'Choose an .xlsx or .csv export']);
  });
});
