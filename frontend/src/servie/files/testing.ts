/* In the unit tests this takes the place of workers.ts and picture.ts, which need the files of hosted/: Karma's
   build cannot read those, whose imports end in .ts. The journeys (e2e-servie/) run the real ones. */

const absent = (..._given: unknown[]): never => {
  throw new Error('Not in the unit tests');
};
export const knowledgeWorker = absent;
export const ticketWorker = absent;
export const drawSummary = absent;
