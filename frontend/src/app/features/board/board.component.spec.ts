import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Task } from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { TaskService } from '../tasks/task.service';
import { BoardComponent } from './board.component';

const task = (id: number, status: string) => ({ id, status, title: `Task ${id}`, category: 'x', priority: 'normal', owner: { id: 1, full_name: 'Ada Tan' },
  tags: [], checklist: [], milestones: [], collaborators: [] }) as unknown as Task;

describe('BoardComponent (what moves)', () => {
  let fixture: ComponentFixture<BoardComponent>;
  let el: HTMLElement;
  let answer: Task[];

  beforeEach(fakeAsync(() => {
    dispatchEvent(new Event('pointerdown'));
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((query) => (query.includes('reduced-motion') ? ({ matches: false } as MediaQueryList) : real(query)));
    answer = [task(1, 'backlog'), task(2, 'backlog')];
    TestBed.configureTestingModule({
      imports: [BoardComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: TaskService, useValue: { list: () => of(answer), users: () => of([]), tags: () => of([]), setStatus: () => of({}) } },
        { provide: ReferenceService, useValue: { load: () => Promise.resolve(), categoryOptions: () => [], categoryName: (key: string) => key, categoryTone: () => '' } },
      ],
    });
    fixture = TestBed.createComponent(BoardComponent);
    fixture.detectChanges();
    tick(200);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }));
  afterEach(() => dispatchEvent(new Event('pointerdown')));

  const reload = () => { fixture.componentInstance.reload(); tick(200); fixture.detectChanges(); };

  it('lets the first cards enter, and none after a search', fakeAsync(() => {
    expect(el.querySelectorAll('app-board-card.enter').length).toBe(2);
    reload();
    expect(el.querySelectorAll('app-board-card').length).toBe(2);
    expect(el.querySelectorAll('app-board-card.enter').length).toBe(0);
  }));

  it('does not let a dropped card enter again', fakeAsync(() => {
    const [from, to] = [fixture.componentInstance.byStatus().backlog, fixture.componentInstance.byStatus().done];
    void fixture.componentInstance.drop({
      item: { data: from[0] }, previousContainer: { data: from }, container: { data: to, id: 'done' }, previousIndex: 0, currentIndex: 0,
    } as unknown as CdkDragDrop<Task[]>);
    tick();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-status=done] app-board-card').length).toBe(1);
    expect(el.querySelectorAll('app-board-card.enter').length).toBe(0);
  }));

  it('rings a saved task once, where it went', fakeAsync(() => {
    answer = [task(1, 'done'), task(2, 'backlog')];
    fixture.componentInstance.onSaved(answer[0]);
    fixture.detectChanges();
    expect(el.querySelector('.landed')).toBeNull(); // not in the place it leaves
    tick(200);
    fixture.detectChanges();
    const ringed = el.querySelectorAll('.landed');
    expect(ringed.length).toBe(1);
    expect(ringed[0].closest('.lane')?.getAttribute('data-status')).toBe('done');
    ringed[0].dispatchEvent(new Event('animationend'));
    fixture.detectChanges();
    expect(el.querySelector('.landed')).toBeNull();
  }));

  it('rings nothing after a deletion or a save by keyboard', fakeAsync(() => {
    fixture.componentInstance.onSaved();
    tick(200);
    fixture.detectChanges();
    expect(el.querySelector('.landed')).toBeNull();
    dispatchEvent(new Event('keydown'));
    fixture.componentInstance.onSaved(answer[0]);
    tick(200);
    fixture.detectChanges();
    expect(el.querySelector('.landed')).toBeNull();
  }));
});
