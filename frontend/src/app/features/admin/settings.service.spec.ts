import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { APP_SETTINGS } from './settings-fixtures';
import { SettingsService } from './settings.service';

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('SettingsService', () => {
  it('sends one save at a time, and a refused one does not hold up the next', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const svc = TestBed.inject(SettingsService);

    const first = svc.patch({ org_name: '' }).catch(() => 'refused');
    const second = svc.patch({ session_hours: 8 });
    await settle();
    const one = http.expectOne('/api/settings');
    expect(one.request.body).toEqual({ org_name: '' });
    one.flush({ detail: 'no' }, { status: 422, statusText: 'Unprocessable' });
    expect(await first).toBe('refused');
    await settle();
    const two = http.expectOne('/api/settings');
    expect(two.request.body).toEqual({ session_hours: 8 });
    two.flush({ success: true, data: { ...APP_SETTINGS, session_hours: 8 }, error: null });
    expect((await second).session_hours).toBe(8);
    http.verify();
  });
});
