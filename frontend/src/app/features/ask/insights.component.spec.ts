import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatInsightsComponent } from './insights.component';

const STATUS = {
  articles: 0, knowledge_bases: {}, tickets: 0, imported_at: null, can_import: true, import_asks_readers: true, servicenow_url: '', ticket_form: null,
};

describe('Importing the knowledge base', () => {
  let fixture: ComponentFixture<ChatInsightsComponent>;
  let http: HttpTestingController;
  const el = () => fixture.nativeElement as HTMLElement;
  const choices = () => Array.from(el().querySelectorAll<HTMLInputElement>('input[type=radio]'));
  const labels = () => choices().map((c) => c.closest('label')!.textContent!.trim());

  function show(changes: Partial<typeof STATUS> = {}): void {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ChatInsightsComponent);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('status', { ...STATUS, ...changes });
    fixture.detectChanges();
    fixture.detectChanges(); // the drawer opens in an effect of the first
  }

  /** What was sent with the file. */
  async function choose(answer: { status: number }): Promise<FormData> {
    const file = el().querySelector<HTMLInputElement>('input[type=file]')!;
    const files = new DataTransfer();
    files.items.add(new File(['<xml/>'], 'kb.xml'));
    file.files = files.files;
    file.dispatchEvent(new Event('change'));
    const sent = http.expectOne('/api/chatbot/kb');
    const failed = answer.status >= 400;
    sent.flush(failed ? { detail: 'No.' } : { success: true, data: { kept: 1, dropped: {} } }, { status: answer.status, statusText: 'x' });
    await fixture.whenStable();
    fixture.detectChanges();
    return sent.request.body as FormData;
  }

  it('asks who may read the articles, and keeps them from most staff unless told', async () => {
    show();
    expect(el().querySelector('legend')!.textContent).toBe('Who can read these articles');
    expect(labels()).toEqual(['Staff who can see ticket details', 'All staff']);
    expect(choices().map((c) => c.checked)).toEqual([true, false]);
    expect((await choose({ status: 201 })).get('open_to_all')).toBe('false');
  });

  it('sends the open choice once: the next file starts private again', async () => {
    show();
    choices()[1].click();
    fixture.detectChanges();
    expect((await choose({ status: 400 })).get('open_to_all')).toBe('true');
    expect(choices().map((c) => c.checked)).toEqual([false, true]); // nothing was imported
    expect((await choose({ status: 201 })).get('open_to_all')).toBe('true');
    expect(choices().map((c) => c.checked)).toEqual([true, false]);
  });

  it('shows no choice, and sends none, where the knowledge bases decide', async () => {
    show({ import_asks_readers: false });
    expect(choices()).toEqual([]);
    expect(el().querySelector('fieldset')).toBeNull();
    expect((await choose({ status: 201 })).has('open_to_all')).toBeFalse();
  });
});
