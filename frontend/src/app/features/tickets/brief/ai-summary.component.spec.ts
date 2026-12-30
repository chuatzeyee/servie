import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, throwError } from 'rxjs';
import { TicketsApi } from '../data/tickets-api';
import { Analysis, InsightQuery } from '../models';
import { AiSummaryComponent, GeneratedSummary } from './ai-summary.component';

const QUERY: InsightQuery = { scope: '', date_from: '2026-07-06', date_to: '2026-07-12', compare: 'prev', noise: 'hide' };

describe('AiSummaryComponent', () => {
  let calls: InsightQuery[];
  let reply: Subject<Analysis>;
  let fail: boolean;

  beforeEach(() => {
    calls = [];
    fail = false;
    reply = new Subject<Analysis>();
    const api = {
      analyse: (q: InsightQuery) => {
        calls.push(q);
        return fail ? throwError(() => new HttpErrorResponse({ status: 400, error: { detail: 'No tickets in this range to analyse. Choose another period' } })) : reply;
      },
    };
    TestBed.configureTestingModule({ imports: [AiSummaryComponent], providers: [{ provide: TicketsApi, useValue: api }] });
  });

  function create() {
    const fixture = TestBed.createComponent(AiSummaryComponent);
    fixture.componentRef.setInput('query', QUERY);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const generate = () => {
      (el.querySelector('button.generate') as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    return { fixture, el, generate };
  }

  it('generates a summary for the current view and renders markdown, provider and time', () => {
    const { fixture, el, generate } = create();
    generate();
    expect(calls).toEqual([QUERY]);
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    reply.next({ analysis: '## Week 28\n\n- **Printers** up', provider: 'local', generated_at: '2026-10-03T09:05:00' });
    fixture.detectChanges();
    expect(el.querySelector('.md h3')?.textContent).toBe('Week 28');
    expect(el.querySelector('.md li strong')?.textContent).toBe('Printers');
    expect(el.querySelector('.meta')?.textContent).toContain('Built-in analyser');
    expect(el.querySelector('.meta')?.textContent).toContain('3 Oct 2026, 09:05');
  });

  it('names a self-hosted or other AI service as the writer', () => {
    const { fixture, el, generate } = create();
    generate();
    reply.next({ analysis: 'Quiet week', provider: 'openai', generated_at: '2026-10-03T09:05:00' });
    fixture.detectChanges();
    expect(el.querySelector('.meta')?.textContent).toContain('AI service');
  });

  it('forgets the summary when the view changes', () => {
    const { fixture, el, generate } = create();
    generate();
    reply.next({ analysis: 'Quiet week', provider: 'local', generated_at: '2026-10-03T09:05:00' });
    fixture.detectChanges();
    expect(el.querySelector('.md')).not.toBeNull();
    fixture.componentRef.setInput('query', { ...QUERY, scope: 'incident' });
    fixture.detectChanges();
    expect(el.querySelector('.md')).toBeNull();
    expect(el.querySelector('button.generate')).not.toBeNull();
  });

  it('hands each generated summary, with the view it describes, to the host (deck closing slide)', () => {
    const { fixture, generate } = create();
    const handed: GeneratedSummary[] = [];
    fixture.componentInstance.generated.subscribe((g) => handed.push(g));
    generate();
    expect(handed).toEqual([]);
    const analysis = { analysis: 'Quiet week', provider: 'local', generated_at: '2026-10-03T09:05:00' };
    reply.next(analysis);
    expect(handed).toEqual([{ query: QUERY, analysis }]);
  });

  it('hands nothing over when generation fails', () => {
    fail = true;
    const { fixture, generate } = create();
    const handed: GeneratedSummary[] = [];
    fixture.componentInstance.generated.subscribe((g) => handed.push(g));
    generate();
    expect(handed).toEqual([]);
  });

  it('shows the API error with a retry', () => {
    fail = true;
    const { el, generate } = create();
    generate();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('No tickets in this range to analyse. Choose another period');
    expect(el.querySelector('button.generate')?.textContent).toContain('Try again');
  });
});
