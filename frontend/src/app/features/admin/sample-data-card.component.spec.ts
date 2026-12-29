import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { ReferenceService } from '../../core/reference.service';
import { SampleDataCardComponent, SampleStatus } from './sample-data-card.component';

const NONE: SampleStatus = { offered: true, added: false, removed: false, stays: [] };
const OFFICE = { name: 'Sample office', kind: 'site', why: 'Used by 1 warehouse' };

describe('SampleDataCardComponent', () => {
  let fixture: ComponentFixture<SampleDataCardComponent>;
  let api: jasmine.SpyObj<ApiService>;
  let reload: jasmine.Spy;

  async function show(status: SampleStatus): Promise<HTMLElement> {
    api = jasmine.createSpyObj<ApiService>('api', ['get', 'post', 'delete']);
    api.get.and.returnValue(of(status));
    reload = jasmine.createSpy('load');
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: api }, { provide: ReferenceService, useValue: { load: reload } }],
    });
    fixture = TestBed.createComponent(SampleDataCardComponent);
    await settle();
    return fixture.nativeElement as HTMLElement;
  }
  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  async function press(): Promise<void> {
    fixture.nativeElement.querySelector('button').click();
    await settle();
  }

  it('is not there when sample data is not offered', async () => {
    expect((await show({ ...NONE, offered: false })).textContent!.trim()).toBe('');
  });

  it('adds it, then offers to remove it', async () => {
    const el = await show(NONE);
    api.post.and.returnValue(of({ ...NONE, added: true }));
    await press();
    expect(api.post).toHaveBeenCalledOnceWith('/setup/sample');
    expect(el.querySelector('button')!.textContent).toBe('Remove sample data');
    expect(reload).toHaveBeenCalled();
  });

  it('asks before removing', async () => {
    await show({ ...NONE, added: true });
    const ask = spyOn(window, 'confirm').and.returnValue(false);
    await press();
    expect(ask).toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('says what stayed and why', async () => {
    const el = await show({ ...NONE, added: true });
    expect(el.querySelector('li')).toBeNull();
    spyOn(window, 'confirm').and.returnValue(true);
    api.delete.and.returnValue(of({ ...NONE, added: true, removed: true, stays: [OFFICE] }));
    await press();
    expect(el.querySelector('h3')!.textContent).toBe('Removed, except what you use');
    expect(el.querySelector('li')!.textContent).toBe('Sample office site. Used by 1 warehouse');
  });

  it("shows the server's reason when it refuses", async () => {
    const el = await show(NONE);
    api.post.and.returnValue(throwError(() => ({ error: { detail: 'Rename it first.' } })));
    await press();
    expect(el.querySelector('[role=alert]')!.textContent).toBe('Rename it first.');
    expect(el.querySelector('button')!.disabled).toBeFalse();
  });
});
