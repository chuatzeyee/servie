import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { Task, TaskCategory } from '../../core/models';
import { BoardComponent } from '../board/board.component';
import { PresentComponent } from '../huddle/present.component';
import { TableComponent } from '../table/table.component';
import { TaskCardComponent } from './task-card.component';
import { TaskDrawerComponent } from './task-drawer.component';

const list = (...names: string[]): TaskCategory[] => names.map((name, sort) => ({ key: name.toLowerCase(), name: `The ${name}`, sort }));
const LISTED = list('Projects', 'Desk', 'Other');
const task = (id: number, category: string, more: Partial<Task> = {}): Task => ({
  id, title: `T${id}`, description: '', category, status: 'backlog', priority: 'normal', start_date: null, end_date: null,
  owner: { id: 1, full_name: 'Ana Lim' } as Task['owner'], approval_needed: '', approval_due: null, blocked_on: '',
  support_needed: '', accesses_needed: '', external_stakeholders: '', raise_at_huddle: false, recurring: 'none',
  created_at: '', updated_at: '', collaborators: [], tags: [], checklist: [], milestones: [], comments: [], ...more,
});

describe('task categories', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: AuthService, useValue: { can: () => false, user: () => null } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({ id: '1' }) } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  const reply = (req: TestRequest, data: unknown): void => req.flush({ success: true, data, error: null });
  /** Answers whatever asked for the lists. */
  const answer = (categories: TaskCategory[]): void =>
    http.match('/api/reference').forEach((r) => reply(r, { networks: [], sites: [], categories }));
  const fail = (): void => http.match('/api/reference').forEach((r) => r.error(new ProgressEvent('error')));
  const answerTasks = (...tasks: Task[]): void => http.match((r) => r.url === '/api/tasks').forEach((r) => reply(r, tasks));
  function make<T>(type: Type<T>, inputs: Record<string, unknown> = {}): ComponentFixture<T> {
    const f = TestBed.createComponent(type);
    Object.entries(inputs).forEach(([k, v]) => f.componentRef.setInput(k, v));
    settle(f);
    return f;
  }
  function settle(f: ComponentFixture<unknown>): HTMLElement {
    f.detectChanges();
    tick();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }
  const texts = (s: HTMLSelectElement): string[] => Array.from(s.options).map((o) => o.text.trim());
  const picker = (el: HTMLElement): HTMLSelectElement => el.querySelector<HTMLSelectElement>('#t-cat')!;
  function pick(s: HTMLSelectElement, value: string): void {
    s.value = value;
    s.dispatchEvent(new Event('change'));
  }

  // ---------- drawer ----------

  function save(f: ComponentFixture<TaskDrawerComponent>): TestRequest {
    f.componentInstance.draft.title = 'New printer';
    void f.componentInstance.save();
    return http.expectOne((r) => r.method !== 'GET');
  }

  it('starts a new task on Other, and leaves that choice to the server', fakeAsync(() => {
    const f = make(TaskDrawerComponent);
    answer(LISTED);
    const el = settle(f);
    expect(texts(picker(el))).toEqual(['The Projects', 'The Desk', 'The Other']);
    expect(picker(el).value).toBe('other');
    expect(save(f).request.body.category).toBeNull();
    flush();
  }));

  it('sends the category that was picked', fakeAsync(() => {
    const f = make(TaskDrawerComponent);
    answer(LISTED);
    const el = settle(f);
    pick(picker(el), 'desk');
    settle(f);
    expect(picker(el).value).toBe('desk');
    expect(save(f).request.body.category).toBe('desk');
    flush();
  }));

  it('starts without a category when Other is not listed, and can go back to none', fakeAsync(() => {
    const f = make(TaskDrawerComponent);
    answer(list('Projects'));
    const el = settle(f);
    expect(texts(picker(el))).toEqual(['No category', 'The Projects']);
    expect(picker(el).value).toBe('');
    pick(picker(el), 'projects');
    settle(f);
    expect(picker(el).value).toBe('projects');
    pick(picker(el), '');
    settle(f);
    expect(save(f).request.body.category).toBe('');
    flush();
  }));

  it('shows the category of a task it edits, listed or not, and keeps it', fakeAsync(() => {
    for (const [held, options, shown] of [
      ['desk', ['The Projects', 'The Desk', 'The Other'], 'The Desk'],
      ['old-lab', ['The Projects', 'The Desk', 'The Other', 'old-lab'], 'old-lab'],
      ['', ['No category', 'The Projects', 'The Desk', 'The Other'], 'No category'],
    ] as const) {
      const f = make(TaskDrawerComponent, { task: task(1, held) });
      answer(LISTED);
      const el = settle(f);
      expect(texts(picker(el))).toEqual([...options]);
      expect(picker(el).selectedOptions[0].text.trim()).toBe(shown);
      const patch = save(f);
      expect(patch.request.body.category).toBe(held);
      patch.error(new ProgressEvent('error'));
      flush();
      f.destroy();
    }
  }));

  it('says why a save was refused, and reads the list again', fakeAsync(() => {
    const f = make(TaskDrawerComponent, { task: task(1, 'desk') });
    answer(LISTED);
    settle(f);
    const alert = (): string => settle(f).querySelector('[role=alert]')!.textContent!.trim();
    const status = { status: 422, statusText: 'Unprocessable Entity' };
    save(f).flush({ detail: 'No such category' }, status);
    expect(alert()).toBe('No such category');
    answer(list('Projects', 'Other'));
    expect(texts(picker(settle(f)))).toEqual(['The Projects', 'The Other', 'desk']);
    save(f).flush({ detail: [{ loc: ['body', 'title'], msg: 'Too long', type: 'x' }] }, status);
    expect(alert()).toBe('Too long');
    answer(LISTED);
    save(f).error(new ProgressEvent('error'));
    expect(alert()).toBe('Could not save the task. Check what you entered and try again.');
    http.expectNone('/api/reference');
    flush();
  }));

  // ---------- card ----------

  it('puts the name on the card once it is known, in room kept for it', fakeAsync(() => {
    const f = make(TaskCardComponent, { task: task(1, 'desk') });
    const cat = (): HTMLElement | null => (f.nativeElement as HTMLElement).querySelector('.cat');
    const height = (f.nativeElement as HTMLElement).offsetHeight;
    expect(cat()!.textContent!.trim()).toBe('');
    void f.componentInstance['ref'].load();
    answer(LISTED);
    settle(f);
    expect(cat()!.textContent).toBe('The Desk');
    expect((f.nativeElement as HTMLElement).offsetHeight).toBe(height);
    f.componentRef.setInput('task', task(1, 'old-lab'));
    settle(f);
    expect(cat()!.textContent).toBe('old-lab');
    f.componentRef.setInput('task', task(1, ''));
    settle(f);
    expect(cat()).toBeNull();
    expect((f.nativeElement as HTMLElement).querySelector('.tcard-top')).toBeNull();
    f.componentRef.setInput('task', task(1, '', { raise_at_huddle: true }));
    expect(settle(f).querySelector('.tcard-top .flag')).not.toBeNull();
  }));

  // ---------- board, table, huddle ----------

  it('filters the board by the listed categories, in order', fakeAsync(() => {
    const f = make(BoardComponent);
    answer(LISTED);
    tick(200);
    answerTasks(task(1, 'desk'));
    const el = settle(f);
    const filter = el.querySelector<HTMLSelectElement>('select[aria-label=Category]')!;
    expect(texts(filter)).toEqual(['All categories', 'The Projects', 'The Desk', 'The Other']);
    pick(filter, 'desk');
    tick(200);
    const req = http.expectOne((r) => r.url === '/api/tasks' && r.params.get('category') === 'desk');
    reply(req, []);
    void f.componentInstance['ref'].load();
    answer(list('Projects'));
    settle(f);
    expect(filter.selectedOptions[0].text.trim()).withContext('the filter still in use').toBe('desk');
    flush();
  }));

  it('groups the table in the order of the list, then what is not listed, then no category', fakeAsync(() => {
    const f = make(TableComponent);
    answerTasks(task(1, ''), task(2, 'old-lab'), task(3, 'other'), task(4, 'projects'), task(5, 'other'));
    f.componentInstance.groupBy = 'category';
    f.componentInstance.regroup();
    settle(f);
    answer(LISTED);
    const el = settle(f);
    expect(Array.from(el.querySelectorAll('.tg-head')).map((h) => h.textContent!.trim().replace(/\s+/g, ' '))).toEqual([
      'The Projects1', 'The Other2', 'old-lab1', 'No category1',
    ]);
    flush();
  }));

  it('names the category on a huddle slide, and none for a task without one', fakeAsync(() => {
    const f = make(PresentComponent);
    answer(LISTED);
    const items = [task(1, 'desk'), task(2, '')].map((t) => ({ id: t.id, title: t.title, notes: '', source: 'manual', task: t }));
    reply(http.expectOne('/api/huddles/1'), { id: 1, title: 'Weekly', scheduled_for: null, status: 'live', items });
    f.componentInstance.next();
    expect(settle(f).querySelector('.slide-cat')!.textContent).toBe('The Desk');
    f.componentInstance.next();
    expect(settle(f).querySelector('.slide-cat')).toBeNull();
    f.destroy();
    flush();
  }));

  it('shows keys when the list cannot be read', fakeAsync(() => {
    const f = make(TaskDrawerComponent, { task: task(1, 'desk') });
    fail();
    const el = settle(f);
    expect(texts(picker(el))).toEqual(['desk']);
    expect(picker(el).value).toBe('desk');
    expect(el.textContent).toContain('Could not load the categories.');
    flush();
  }));
});
