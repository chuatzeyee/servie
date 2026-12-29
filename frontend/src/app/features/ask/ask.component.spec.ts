import { HttpDownloadProgressEvent, HttpEventType } from '@angular/common/http';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { User } from '../../core/models';
import { AskComponent } from './ask.component';
import { provideRouter } from '@angular/router';

const SOURCES = [{ kind: 'kb', ref: 'KB0000001', title: 'Clear a paper jam', url: 'https://sn/kb_view.do?sysparm_article=KB0000001', has_images: false }];
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

describe('AskComponent', () => {
  let fixture: ComponentFixture<AskComponent>;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ imports: [AskComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AskComponent);
    fixture.detectChanges();
    http.expectOne('/api/chatbot/status').flush({ success: true, data: { articles: 100, knowledge_bases: {}, tickets: 0, imported_at: null, can_import: false, servicenow_url: 'https://sn', ticket_form: null } });
  });

  afterEach(() => http.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const ask = (q: string) => {
    const box = el().querySelector('textarea')!;
    box.value = q;
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    return http.expectOne('/api/chatbot/ask/stream');
  };
  const progress = (req: ReturnType<typeof ask>, text: string) => {
    req.event({ type: HttpEventType.DownloadProgress, loaded: text.length, partialText: text } as HttpDownloadProgressEvent);
    fixture.detectChanges();
  };

  it('shows the answer as it streams, then numbered citations, sources and actions', () => {
    const req = ask('My printer is jammed');
    expect(req.request.body).toEqual({ question: 'My printer is jammed', history: [] });
    expect(el().querySelector('.q')?.textContent).toContain('My printer is jammed');
    expect(el().querySelector('app-turn .status')?.textContent).toContain('Searching the knowledge base');

    let text = sse('sources', { id: 7, sources: SOURCES });
    progress(req, text);
    expect(el().querySelector('app-turn .status')?.textContent).toContain('Found 1 source, writing the answer');

    text += sse('delta', { text: '1. Open the front cover ' });
    progress(req, text);
    expect(el().querySelector('app-answer ol li')?.textContent).toContain('Open the front cover');
    expect(el().querySelector('.caret')).not.toBeNull();
    expect(el().querySelector('.send.stop')).not.toBeNull();

    text += sse('delta', { text: 'and pull the paper out. [KB0000001]' }) + sse('done', { id: 7, cited: ['KB0000001'], matched: true });
    progress(req, text);
    expect(el().querySelector('.caret')).toBeNull();
    expect(el().querySelector('app-answer .cite')?.textContent?.trim()).toBe('1');
    expect(el().querySelector('.sources .title')?.textContent).toContain('Clear a paper jam');
    expect(el().querySelector('.sources .open')?.textContent).toContain('Open in the ticket system'); // it has no name yet
    TestBed.inject(AuthService).user.set({ ticket_system: { name: 'ServiceNow', url: '', direct_upload: true } } as User);
    fixture.detectChanges();
    expect(el().querySelector('.sources .open')?.textContent).toContain('Open in ServiceNow');
    expect(el().querySelectorAll('app-turn .act').length).toBe(4); // copy, helpful, not helpful, ask again
  });

  it('stops on request, keeping what was written, and keeps the conversation for this session', () => {
    const req = ask('How do I set up Authenticator?');
    progress(req, sse('sources', { id: 8, sources: SOURCES }) + sse('delta', { text: 'Open the app' }));
    (el().querySelector('.send.stop') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(req.cancelled).toBeTrue();
    expect(el().querySelector('app-turn .note')?.textContent).toContain('Stopped');
    const saved = JSON.parse(sessionStorage.getItem('svcland_ithelp_v1')!);
    expect(saved.map((t: { role: string; content: string }) => t.content)).toEqual(['How do I set up Authenticator?', 'Open the app']);
  });

  it('offers a ticket when the knowledge base has nothing', () => {
    const req = ask('lunch menu');
    progress(req, sse('sources', { id: 9, sources: [] }) + sse('delta', { text: 'I could not find this.' }) + sse('done', { id: 9, cited: [], matched: false }));
    expect(el().querySelector('.ticket')?.textContent).toContain('Raise a ticket');
    expect(el().querySelectorAll('app-turn .act').length).toBe(2); // copy and ask again: nothing to rate
  });

  it('shows a past case card without its ref', () => {
    const sources = [{ kind: 'case', ref: 'CASE1', title: 'Based on a past resolved case', url: null, has_images: false }];
    const req = ask('How do I reset my password?');
    progress(req, sse('sources', { id: 10, sources }) + sse('delta', { text: 'Restart the printer. [CASE1]' }) + sse('done', { id: 10, cited: ['CASE1'], matched: true }));
    const card = el().querySelector('.sources .card');
    expect(card?.textContent).toContain('Based on a past resolved case');
    expect(card?.textContent).toContain('Past case');
    expect(card?.textContent).not.toContain('CASE1');
  });

  it('raising a ticket lists only article refs', async () => {
    const sources = [
      { kind: 'kb', ref: 'KB0000002', title: 'Reset your password', url: 'https://sn/kb_view.do?sysparm_article=KB0000002', has_images: false },
      { kind: 'case', ref: 'CASE1', title: 'Based on a past resolved case', url: null, has_images: false },
    ];
    const req = ask('My password is locked');
    progress(req, sse('sources', { id: 11, sources }) + sse('delta', { text: 'Reset it. [KB0000002]' }) + sse('done', { id: 11, cited: ['KB0000002'], matched: true }));
    (el().querySelector('[aria-label="Not helpful"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne('/api/chatbot/feedback').flush({ success: true });
    fixture.detectChanges();
    const writeText = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    spyOn(window, 'open');
    (el().querySelector('.ticket .btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    const [text] = writeText.calls.mostRecent().args;
    expect(text).toContain('KB0000002');
    expect(text).not.toContain('CASE1');
  });

  it('offers to raise a ticket only when there is a ticket system', () => {
    fixture = TestBed.createComponent(AskComponent);
    fixture.detectChanges();
    http.expectOne('/api/chatbot/status').flush({ success: true, data: { articles: 1, knowledge_bases: {}, tickets: 0, imported_at: null, can_import: false, servicenow_url: '', ticket_form: null } });
    progress(ask('lunch menu'), sse('sources', { id: 9, sources: [] }) + sse('delta', { text: 'Not covered.' }) + sse('done', { id: 9, cited: [], matched: false }));
    expect(el().querySelector('.ticket')).not.toBeNull();
    expect(el().querySelector('.ticket button')).toBeNull();
  });
});
