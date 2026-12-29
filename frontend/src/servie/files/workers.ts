/* The workers of hosted/. The build finds each by its literal address, relative to this file, and makes a
   file of its own of it. */

export const knowledgeWorker = (): Worker => new Worker(new URL('../../../../hosted/knowledge-reader/worker.ts', import.meta.url), { type: 'module' });

export const ticketWorker = (): Worker => new Worker(new URL('../../../../hosted/reader/worker.ts', import.meta.url), { type: 'module' });
