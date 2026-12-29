import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AppSettings } from '../../core/models';

/** Admin-editable app settings: one method per `/api/settings` endpoint. */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private api = inject(ApiService);
  private queue: Promise<unknown> = Promise.resolve();

  load(): Promise<AppSettings> {
    return firstValueFrom(this.api.get<AppSettings>('/settings'));
  }

  /** One save at a time across the page, so answers arrive in order and the last one is current. */
  patch(changes: Partial<AppSettings>): Promise<AppSettings> {
    return this.inTurn(() => firstValueFrom(this.api.patch<AppSettings>('/settings', changes)));
  }

  /** Runs `save` after every earlier one has finished, whether or not that one worked. */
  inTurn<T>(save: () => Promise<T>): Promise<T> {
    const run = this.queue.then(save);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
