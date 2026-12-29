import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, from } from 'rxjs';
import { ImportPreview, UploadResult } from '@app/features/tickets/models';

/* Servie: takes the place of src/app/core/file-work.ts. Files are read here, by the readers of hosted/, and
   only what is kept of them is sent. What is behind an import() is fetched when a file is chosen. */

export interface KnowledgeImport {
  kept: number;
  dropped: Record<string, number>;
}

@Injectable({ providedIn: 'root' })
export class FileWork {
  private readonly http = inject(HttpClient);
  private readonly rows = signal<{ sent: number; all: number } | null>(null);
  readonly progress = this.rows.asReadonly();

  importKnowledge(file: File, openToAll: boolean | null, today: string): Observable<KnowledgeImport> {
    return from(this.knowledge(file, openToAll, today));
  }

  private async knowledge(file: File, openToAll: boolean | null, today: string): Promise<KnowledgeImport> {
    const [{ readKnowledge }, { sendKnowledge }, { knowledgeWorker }] = await Promise.all([
      import('@servie/files/worker-talk'), import('@servie/files/send-parts'), import('@servie/files/workers')]);
    return sendKnowledge(this.http, await readKnowledge(knowledgeWorker(), file, today), openToAll);
  }

  importTickets(form: FormData): Observable<UploadResult> {
    const confirmed = ['system', 'mapping', 'dataset', 'date_order'].filter((name) => form.has(name)).map((name) => [name, form.get(name)]);
    return from(this.tickets<UploadResult>({ do: 'import', file: form.get('file'), sent: Object.fromEntries(confirmed) }));
  }

  inspectTickets(form: FormData): Observable<ImportPreview> {
    return from(this.tickets<ImportPreview>({ do: 'inspect', file: form.get('file'), system: form.get('system') }));
  }

  summaryPicture(params: HttpParams): Observable<Blob> {
    return from(import('@servie/files/picture').then(({ drawSummary }) => drawSummary(this.http, params)));
  }

  private async tickets<T>(asked: object): Promise<T> {
    const [{ readTickets }, { ticketWorker }] = await Promise.all([import('@servie/files/worker-talk'), import('@servie/files/workers')]);
    this.rows.set(null);
    return readTickets<T>(ticketWorker(), this.http, asked, (sent, all) => this.rows.set({ sent, all })).finally(() => this.rows.set(null));
  }
}
