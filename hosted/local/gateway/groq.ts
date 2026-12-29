// A stand-in for Groq's API, for a local stack only: the function never reaches the real one from here.
//
//   PUT  /stand-in/groq/<id>                    {"replies": [...]}: what to answer, in order; the last repeats
//   GET  /stand-in/groq/<id>                    what was asked: [{"key", "body"}]
//   POST /stand-in/groq/<id>/chat/completions   what the function calls
//
// A reply: {"status"?, "headers"?, "text": the body as it is, "wait"?: ms before it, "pieces"?: [...] sent
// one after another in place of the text, "stop"?: true ends the connection after them}.
interface Reply {
  status?: number;
  headers?: Record<string, string>;
  text?: string;
  pieces?: string[];
  wait?: number;
  stop?: boolean;
}
const scripts = new Map<string, { replies: Reply[]; calls: { key: string | null; body: unknown }[] }>();
const FREE = { "x-ratelimit-limit-tokens": "8000" };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function body(reply: Reply): BodyInit {
  if (!reply.pieces) return reply.text ?? "";
  const pieces = [...reply.pieces];
  return new ReadableStream({
    async pull(controller) {
      await pause(5);
      const piece = pieces.shift();
      if (piece !== undefined) controller.enqueue(new TextEncoder().encode(piece));
      else if (reply.stop) controller.error(new Error("stopped"));
      else controller.close();
    },
  });
}

export async function answerGroq(request: Request, url: URL): Promise<Response> {
  const [, , , id, ...rest] = url.pathname.split("/");
  if (request.method === "PUT") {
    scripts.set(id, { replies: (await request.json()).replies, calls: [] });
    return new Response(null, { status: 204 });
  }
  const script = scripts.get(id);
  if (!script) return Response.json({ error: { message: "no such script" } }, { status: 404 });
  if (request.method === "GET") return Response.json(script.calls);
  if (rest.join("/") !== "chat/completions") return Response.json({ error: { message: "unknown" } }, { status: 404 });
  script.calls.push({ key: request.headers.get("authorization"), body: await request.json() });
  const reply = script.replies.length > 1 ? script.replies.shift()! : script.replies[0];
  if (reply.wait) await pause(reply.wait);
  return new Response(body(reply), { status: reply.status ?? 200, headers: { ...FREE, ...reply.headers } });
}
