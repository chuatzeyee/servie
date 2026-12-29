import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '@app/core/api.service';

export interface NewPerson {
  readonly email: string;
  readonly full_name: string;
  readonly title: string;
  readonly profile_id: number | null;
}

/** `GET /api/ai`: whether the organisation uses the AI service, and the notice it agrees to by turning it on. */
export interface AiState {
  /** The operator offers it. */
  readonly available: boolean;
  readonly on: boolean;
  readonly calls: number;
  readonly calls_per_day: number;
  readonly notice: {
    readonly version: string;
    readonly provider: string;
    readonly place: string;
    readonly terms: string;
    readonly data: string;
    readonly sent: readonly string[];
    readonly removed: string;
    readonly kept: string;
  };
}

interface ExportStart {
  readonly tables: readonly { readonly name: string; readonly rows: number }[];
  readonly [about: string]: unknown;
}
interface ExportPart {
  readonly rows: readonly unknown[];
  /** The place to go on from; null after the last part. */
  readonly next: string | null;
}

/** What Admin asks that only Servie answers. */
@Injectable({ providedIn: 'root' })
export class HostedService {
  private readonly api = inject(ApiService);

  /** All of them or none; each joins by signing in with the Google account of the address. */
  addPeople(people: readonly NewPerson[]): Promise<unknown> {
    return firstValueFrom(this.api.post('/organisations/people', { people }));
  }

  ai(): Promise<AiState> {
    return firstValueFrom(this.api.get<AiState>('/ai'));
  }

  /** `notice` is the version that was shown: the function takes no yes to another one. */
  setAi(on: boolean, notice: string): Promise<AiState> {
    return firstValueFrom(this.api.put<AiState>('/ai', { on, notice: on ? notice : '' }));
  }

  /** Everything the organisation holds, as one JSON file, read in parts. `progress` is from 0 to 1. */
  async exportAll(progress: (share: number) => void): Promise<Blob> {
    const { tables, ...about } = await firstValueFrom(this.api.post<ExportStart>('/organisations/export'));
    const total = tables.reduce((sum, { rows }) => sum + rows, 0) || 1;
    // strings, so that a large export is never one large object
    const pieces: string[] = [`${JSON.stringify(about).slice(0, -1)},"tables":{`];
    let read = 0;
    for (const [at, { name }] of tables.entries()) {
      pieces.push(`${at ? ',' : ''}\n${JSON.stringify(name)}:[`);
      let after: string | null = null;
      let first = true;
      do {
        const part: ExportPart = await firstValueFrom(
          this.api.get<ExportPart>(`/organisations/export/${name}`, after === null ? undefined : { after }));
        for (const row of part.rows) {
          pieces.push(`${first ? '' : ','}\n${JSON.stringify(row)}`);
          first = false;
        }
        read += part.rows.length;
        progress(Math.min(1, read / total));
        after = part.next;
      } while (after !== null);
      pieces.push(']');
    }
    pieces.push('}}\n');
    return new Blob(pieces, { type: 'application/json' });
  }

  delete(name: string): Promise<unknown> {
    return firstValueFrom(this.api.post('/organisations/delete', { confirm_name: name }));
  }

  leave(): Promise<unknown> {
    return firstValueFrom(this.api.post('/organisations/leave'));
  }
}
