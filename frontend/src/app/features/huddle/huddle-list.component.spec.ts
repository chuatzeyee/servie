import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { HuddleListComponent } from './huddle-list.component';

describe('HuddleListComponent', () => {
  async function buttons(off: string[]): Promise<string[]> {
    const api = jasmine.createSpyObj<ApiService>('api', ['get']);
    api.get.and.callFake(((path: string) => of(
      path === '/huddles' ? [{ id: 1, title: 'Ours', scheduled_for: null, status: 'draft', items: [] }]
        : path.endsWith('/action-items') ? [{ id: 5, text: 'Call them', converted_task_id: null }] : [],
    )) as ApiService['get']);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: AuthService, useValue: { can: (module: string) => !off.includes(module) } },
      ],
    });
    const fixture = TestBed.createComponent(HuddleListComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const found = (fixture.nativeElement as HTMLElement).querySelectorAll('.hud-body button');
    return Array.from(found).map((b) => b.textContent!.trim());
  }

  it('picks an agenda from tasks and turns actions into tasks', async () => {
    expect(await buttons([])).toEqual(['Auto-pick agenda', 'Add', 'Make it a task']);
  });

  it('offers neither without Tasks', async () => {
    expect(await buttons(['tasks'])).toEqual(['Add']);
  });
});
