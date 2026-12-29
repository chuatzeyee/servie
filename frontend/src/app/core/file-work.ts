import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ImportPreview, UploadResult } from '../features/tickets/models';

/** What came of a knowledge base: the articles kept, and how many were left out for which reason. */
export interface KnowledgeImport {
  kept: number;
  dropped: Record<string, number>;
}
interface Envelope<T> {
  data: T;
}

/**
 * The work on whole files, which the server does here. In Servie the browser does it, since a function has
 * two seconds for a request: src/servie/edition/file-work.ts takes this file's place.
 */
@Injectable({ providedIn: 'root' })
export class FileWork {
  private readonly http = inject(HttpClient);
  /** Rows of an import sent so far. Here a file goes in one piece. */
  readonly progress = signal<{ sent: number; all: number } | null>(null).asReadonly();

  /** `openToAll` is null where the server does not ask who may read. `today` is for the edition that reads here. */
  importKnowledge(file: File, openToAll: boolean | null, _today: string): Observable<KnowledgeImport> {
    const form = new FormData();
    form.append('file', file);
    if (openToAll !== null) form.append('open_to_all', String(openToAll));
    return this.post('/api/chatbot/kb', form);
  }

  /** `form` has the file, and with a confirmed match its system, mapping, dataset and date_order. */
  importTickets(form: FormData): Observable<UploadResult> {
    return this.post('/api/tickets/upload', form);
  }

  inspectTickets(form: FormData): Observable<ImportPreview> {
    return this.post('/api/tickets/import/inspect', form);
  }

  summaryPicture(params: HttpParams): Observable<Blob> {
    return this.http.get('/api/tickets/mobile-summary', { params, responseType: 'blob' });
  }

  private post<T>(url: string, form: FormData): Observable<T> {
    return this.http.post<Envelope<T>>(url, form).pipe(map(({ data }) => data));
  }
}
