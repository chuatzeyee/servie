import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { StudioFeedComponent } from './studio-feed.component';

const entry = (id: number, full_name: string, action: string, entity_label: string, at: string) =>
  ({ id, actor: { id, full_name }, action, entity_type: '', entity_id: null, entity_label, detail: {}, at });

describe('StudioFeedComponent', () => {
  it('shows the activity by day, and only what fits the search', async () => {
    const items = [
      entry(3, 'Ann', 'create_task', 'Order cables', '2026-12-29T10:00:00'),
      entry(2, 'Ben', 'update_user', 'Cara', '2026-12-29T09:00:00'),
      entry(1, 'Ann', 'delete_task', 'Old printer', '2026-12-28T09:00:00'),
    ];
    TestBed.configureTestingModule({ imports: [StudioFeedComponent], providers: [{ provide: ApiService, useValue: { get: () => of(items) } }] });
    const fixture = TestBed.createComponent(StudioFeedComponent);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelectorAll('.day').length).toBe(2);
    expect(page.textContent).toContain('edited the details of');

    const search = page.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'ann printer';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(page.querySelectorAll('.event').length).toBe(1);
    expect(page.querySelector('.event')!.textContent).toContain('Old printer');
    fixture.destroy();
  });
});
