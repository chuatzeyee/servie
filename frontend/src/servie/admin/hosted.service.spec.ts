import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '@app/core/api.service';
import { HostedService } from './hosted.service';

describe('the export of an organisation', () => {
  it('is one file, put together from the parts of each table', async () => {
    const parts: Record<string, { rows: unknown[]; next: string | null }> = {
      'tasks|': { rows: [{ id: 1 }, { id: 2 }], next: '[2]' },
      'tasks|[2]': { rows: [{ id: 3 }], next: null },
      'users|': { rows: [], next: null },
    };
    const api = {
      post: () => of({ format: 1, organisation: { address: 'northwind' }, tables: [{ name: 'tasks', rows: 3 }, { name: 'users', rows: 0 }] }),
      get: (path: string, params?: { after: string }) => of(parts[`${path.split('/').pop()}|${params?.after ?? ''}`]),
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    const shares: number[] = [];
    const file = await TestBed.inject(HostedService).exportAll((share) => shares.push(share));
    expect(JSON.parse(await file.text())).toEqual({
      format: 1, organisation: { address: 'northwind' }, tables: { tasks: [{ id: 1 }, { id: 2 }, { id: 3 }], users: [] },
    });
    expect(shares).toEqual([2 / 3, 1, 1]);
  });
});
