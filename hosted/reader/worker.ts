// The worker that reads and sends a file, so that the page stays quick. The page keeps the sign-in: the worker
// asks it to make each call.
//
//   page to worker    { do: "inspect", file, system } or { do: "import", file, sent }
//                     { answer: n, status, body } or { answer: n, failed: true }
//   worker to page    { call: n, path, body }, { progress: [sent, all] }
//                     and once { done: { status, body } }; a refusal has the body { detail } as from the function
import { type Answer, type Call, type Chosen, type Confirmed, Declined, importFile, inspectFile } from "./import.ts";
import { LIMITS, Refused, TOO_LARGE } from "./limits.ts";

interface Page {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: Asked | Answered }) => void) | null;
}
type Asked = { do: "inspect"; file: File; system: string } | { do: "import"; file: File; sent: Confirmed };
type Answered = { answer: number } & (Answer | { failed: true });

const page = globalThis as unknown as Page;
const waiting = new Map<number, { resolve: (answer: Answer) => void; reject: (problem: Error) => void }>();
let calls = 0;

const call: Call = (path, body) =>
  new Promise((resolve, reject) => {
    calls += 1;
    waiting.set(calls, { resolve, reject });
    page.postMessage({ call: calls, path, body });
  });

async function run(asked: Asked): Promise<Answer> {
  try {
    if (asked.file.size > LIMITS.file) throw new Refused(TOO_LARGE, 413);
    const file: Chosen = { name: asked.file.name, bytes: new Uint8Array(await asked.file.arrayBuffer()) };
    if (asked.do === "inspect") return await inspectFile(call, file, asked.system);
    return await importFile(call, file, asked.sent, { progress: (sent, all) => page.postMessage({ progress: [sent, all] }) });
  } catch (problem) {
    if (problem instanceof Declined) return problem.answer;
    if (problem instanceof Refused) return { status: problem.status, body: { detail: problem.message } };
    return { status: 0, body: { detail: "Servie did not answer. Look at the list of uploads before you import this file again." } };
  }
}

page.onmessage = async ({ data }) => {
  if ("do" in data) {
    page.postMessage({ done: await run(data) });
    return;
  }
  const { resolve, reject } = waiting.get(data.answer)!;
  waiting.delete(data.answer);
  if ("failed" in data) reject(new Error("no answer"));
  else resolve({ status: data.status, body: data.body });
};
