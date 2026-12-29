// In place of the page, for hosted/harness/reader.py: each line of the standard input is a file and where to
// send it, and the answer is what the page would show.
import { createInterface } from "node:readline";
import { type Answer, type Call, Declined, importFile, inspectFile } from "../import.ts";
import { Refused } from "../limits.ts";

async function answer(line: string): Promise<Answer> {
  const { url, headers, inspect, name, file, sent } = JSON.parse(line);
  const call: Call = async (path, body) => {
    const response = await fetch(url + path, {
      method: "POST", headers: { ...headers, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text.startsWith("{") ? JSON.parse(text) : null };
  };
  try {
    const chosen = { name, bytes: new Uint8Array(Buffer.from(file, "base64")) };
    return await (inspect ? inspectFile(call, chosen, sent.system) : importFile(call, chosen, sent));
  } catch (problem) {
    if (problem instanceof Declined) return problem.answer;
    if (problem instanceof Refused) return { status: problem.status, body: { detail: problem.message } };
    throw problem;
  }
}

for await (const line of createInterface({ input: process.stdin })) process.stdout.write(`${JSON.stringify(await answer(line))}\n`);
