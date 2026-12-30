// Refusals, in the two forms that the self-hosted server gives them: {"detail": ...} from a route, and
// the envelope for what the database refuses.

export type Detail = string | unknown[] | Record<string, unknown>;

/** FastAPI's HTTPException: throw it anywhere, and the request's transaction is undone. */
export class Refusal extends Error {
  constructor(readonly status: number, readonly detail: Detail, readonly headers: Record<string, string> = {}) {
    super(typeof detail === "string" ? detail : "refused");
  }
}

export function refuse(status: number, detail: Detail): never {
  throw new Refusal(status, detail);
}

export const ok = (data: unknown = null, meta?: Record<string, unknown>) =>
  ({ success: true, data, error: null, ...(meta ? { meta } : {}) });

const err = (message: string) => ({ success: false, data: null, error: message });

const RETRY = "This clashes with something already saved. Reload the page and try again";

/** The SQLSTATE of what a query threw, or undefined. */
export const sqlState = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
};

/** A uniqueness race or a constrained delete: SQLAlchemy's IntegrityError. */
export const isConflict = (error: unknown): boolean => sqlState(error)?.startsWith("23") ?? false;

export function errorResponse(error: unknown): Response {
  if (error instanceof Refusal) {
    return Response.json({ detail: error.detail }, { status: error.status, headers: error.headers });
  }
  const state = sqlState(error);
  if (state?.startsWith("SV")) {  // servie's own SQL functions: SV403 is a 403
    return Response.json({ detail: (error as Error).message }, { status: Number(state.slice(2)) });
  }
  if (state?.startsWith("23")) return Response.json(err(RETRY), { status: 409 });
  if (state?.startsWith("22")) return Response.json(err("Something you entered can't be saved. Check it and try again"), { status: 422 });
  if (state === "40P01" || state === "55P03") {
    return Response.json(err("Someone else is changing this. Try again in a moment"), { status: 409 });
  }
  // the message may quote a row: the log gets the kind and the place, never the values
  console.error("failed", state ?? "", error instanceof Error ? `${error.name} ${error.stack?.split("\n").slice(1, 6).join("\n")}` : "");
  return new Response("Internal Server Error", { status: 500 });
}
