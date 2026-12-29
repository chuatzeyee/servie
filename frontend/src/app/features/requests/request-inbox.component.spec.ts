import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { RequestInboxComponent } from './request-inbox.component';

describe('RequestInboxComponent', () => {
  let fixture: ComponentFixture<RequestInboxComponent>;
  let api: jasmine.SpyObj<ApiService>;
  let router: jasmine.SpyObj<Router>;

  /** Accept the one request; the button's label. */
  async function accept(off: string[], taskId: number | null): Promise<string> {
    api = jasmine.createSpyObj<ApiService>('api', ['get', 'post']);
    api.get.and.returnValue(of([{
      id: 3, requester_name: 'Dana', requester_email: 'dana@example.com', location: '', summary: 'A monitor',
      detail: '', status: 'new', converted_task_id: null, created_at: '2026-12-27T01:00:00Z',
    }]));
    api.post.and.returnValue(of({ task_id: taskId }));
    router = jasmine.createSpyObj<Router>('router', ['navigate']);
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: { can: (module: string) => !off.includes(module) } },
      ],
    });
    fixture = TestBed.createComponent(RequestInboxComponent);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.btn-primary')!;
    const label = button.textContent!.trim();
    button.click();
    await fixture.whenStable();
    return label;
  }

  it('opens the task made from an accepted request', async () => {
    expect(await accept([], 8)).toBe('Accept as task');
    expect(router.navigate).toHaveBeenCalledOnceWith(['/board'], { queryParams: { task: 8 } });
  });

  it('stays on the list when Tasks is switched off', async () => {
    expect(await accept(['tasks'], null)).toBe('Accept');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});
