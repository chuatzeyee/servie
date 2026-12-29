import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Task } from '../../core/models';
import { BoardCardComponent } from './board-card.component';

const BARE = {
  id: 1, title: 'Short', description: '', category: '', status: 'in_progress', priority: 'normal', start_date: null, end_date: null,
  owner: { id: 1, full_name: 'Ana Lim' }, approval_needed: '', approval_due: null, blocked_on: '', raise_at_huddle: false,
  collaborators: [], tags: [], checklist: [], milestones: [], comments: [],
} as unknown as Task;
const STEPS = [{ id: 1, text: 'a', done: true }, { id: 2, text: 'b', done: false }] as Task['checklist'];
const FULL: Partial<Task> = {
  title: 'A title that goes on and on, over every line that a narrow card could ever give to it and more', priority: 'urgent', raise_at_huddle: true,
  blocked_on: 'A delivery that is late, for a reason that nobody wrote down in fewer words', approval_due: '2027-01-07', checklist: STEPS,
  end_date: '2027-02-01', tags: ['one', 'two'], collaborators: [{ id: 2, full_name: 'Ben Tan' }] as Task['collaborators'],
};

describe('BoardCardComponent', () => {
  let made: ComponentFixture<BoardCardComponent>[] = [];
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] }));
  afterEach(() => (made = []));

  function card(more: Partial<Task> = {}): HTMLElement {
    const f = TestBed.createComponent(BoardCardComponent);
    made.push(f);
    f.componentRef.setInput('task', { ...BARE, ...more });
    (f.nativeElement as HTMLElement).style.width = '190px';
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('is as high with everything as with nothing', () => {
    const bare = card().offsetHeight;
    expect(bare).toBeGreaterThan(100);
    expect(card(FULL).offsetHeight).toBe(bare);
  });

  it('says one thing about the state, the most pressing', () => {
    const state = (more: Partial<Task>): string => card(more).querySelector('.state')!.textContent!.trim();
    expect(state(FULL)).toContain('A delivery that is late');
    expect(state({ ...FULL, blocked_on: '' })).toBe('Approval by 7 Jan');
    expect(state({ ...FULL, blocked_on: '', approval_due: null })).toBe('1/2');
    expect(state({ status: 'blocked' })).toBe('No reason given');
    expect(state({ status: 'backlog', start_date: '2027-01-11' })).toBe('Starts 11 Jan');
    expect(state({ ...FULL, status: 'done' })).toBe('1/2');
    expect(state({})).toBe('');
  });

  it('keeps what it shortens in its tooltips', () => {
    const el = card(FULL);
    expect(el.querySelector('.title')!.getAttribute('title')).toBe(FULL.title!);
    expect(el.querySelector('.tags')!.getAttribute('title')).toBe('one, two');
    expect(el.querySelector('.who')!.getAttribute('title')).toBe('Ana Lim, Ben Tan');
  });
});
