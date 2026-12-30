// The reader in a web worker, so that a large file does not hold up the page:
//
//   const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
//   worker.postMessage({ file, today });   // answers { parts } or { problem }
//
// Send each part in turn as the form field `file` of POST /api/chatbot/kb, named knowledge.json, with
// `open_to_all`. The last answer is the import's; until it comes the old articles stay.
import { MAX_FILE, partsOf, readKnowledge } from "./reader.ts";

const here = self as unknown as { onmessage: (event: MessageEvent<{ file: File; today: string }>) => void; postMessage(answer: unknown): void };

here.onmessage = async ({ data: { file, today } }) => {
  if (!file.name.toLowerCase().endsWith(".xml")) return here.postMessage({ problem: "Choose the XML export of your knowledge base" });
  if (file.size > MAX_FILE) return here.postMessage({ problem: "This file is over 30 MB. Export fewer articles and try again" });
  here.postMessage({ parts: partsOf(readKnowledge(await file.text(), today)) });
};
