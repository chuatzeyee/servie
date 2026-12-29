// Where a JSON text goes wrong, in the words and at the place that Python's json module says. Only
// called once JSON.parse has refused the text.

class Wrong extends Error {
  constructor(message: string, readonly at: number) {
    super(message);
  }
}

const SPACE = /[ \t\n\r]*/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

export function jsonProblem(text: string): { message: string; at: number } {
  let at = 0;
  const skip = () => {
    SPACE.lastIndex = at;
    at += SPACE.exec(text)![0].length;
  };
  const string = () => {
    const start = at;
    for (at += 1; text[at] !== '"'; at += 1) {
      if (at >= text.length) throw new Wrong("Unterminated string starting at", start);
      if (text[at] < " ") throw new Wrong("Invalid control character at", at);
      if (text[at] !== "\\") continue;
      if (at + 1 >= text.length) throw new Wrong("Unterminated string starting at", start);
      if (text[at + 1] === "u") {
        if (!/^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) throw new Wrong("Invalid \\uXXXX escape", at + 2);
        at += 4;
      } else if (!'"\\/bfnrt'.includes(text[at + 1])) throw new Wrong("Invalid \\escape", at);
      at += 1;
    }
    at += 1;
  };
  const items = (close: string, item: () => void) => {
    for (;;) {
      item();
      skip();
      if (text[at] === close) break;
      if (text[at] !== ",") throw new Wrong("Expecting ',' delimiter", at);
      at += 1;
      skip();
    }
    at += 1;
  };
  const pair = () => {
    if (text[at] !== '"') throw new Wrong("Expecting property name enclosed in double quotes", at);
    string();
    skip();
    if (text[at] !== ":") throw new Wrong("Expecting ':' delimiter", at);
    at += 1;
    skip();
    value();
  };
  const value = () => {
    const first = text[at];
    if (first === '"') return string();
    if (first === "{" || first === "[") {
      const close = first === "{" ? "}" : "]";
      at += 1;
      skip();
      if (text[at] === close) at += 1;
      else items(close, first === "{" ? pair : value);
      return;
    }
    const word = ["true", "false", "null"].find((w) => text.startsWith(w, at));
    NUMBER.lastIndex = at;
    const length = word?.length ?? NUMBER.exec(text)?.[0].length;
    if (!length) throw new Wrong("Expecting value", at);
    at += length;
  };
  try {
    skip();
    value();
    skip();
    return { message: "Extra data", at };
  } catch (wrong) {
    if (wrong instanceof Wrong) return { message: wrong.message, at: wrong.at };
    throw wrong;
  }
}
