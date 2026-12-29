import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { KnowledgeImport } from '@app/core/file-work';

const WAIT_MS = 15_000;
/** The function takes ten a minute, and an import has up to twenty. */
const TRIES = 6;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends the parts of a knowledge base one after another. The old articles stay until the last one is there,
 * and its answer is the import's. */
export async function sendKnowledge(http: HttpClient, parts: readonly unknown[], openToAll: boolean | null, wait = pause): Promise<KnowledgeImport> {
  let answer: KnowledgeImport = { kept: 0, dropped: {} };
  for (const part of parts) {
    const form = new FormData();
    form.append('file', new File([JSON.stringify(part)], 'knowledge.json', { type: 'application/json' }));
    if (openToAll !== null) form.append('open_to_all', String(openToAll));
    answer = await send(http, form, wait);
  }
  return answer;
}

async function send(http: HttpClient, form: FormData, wait: typeof pause): Promise<KnowledgeImport> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return (await firstValueFrom(http.post<{ data: KnowledgeImport }>('/api/chatbot/kb', form))).data;
    } catch (error) {
      if (!(error instanceof HttpErrorResponse) || error.status !== 429 || attempt === TRIES) throw error;
      await wait(WAIT_MS);
    }
  }
}
