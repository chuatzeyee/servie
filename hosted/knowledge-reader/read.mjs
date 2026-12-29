// For the tests: reads the XML on the standard input and prints its parts. node read.mjs 2026-12-28
import { partsOf, readKnowledge } from "./reader.ts";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
console.log(JSON.stringify(partsOf(readKnowledge(Buffer.concat(chunks).toString("utf8"), process.argv[2]))));
