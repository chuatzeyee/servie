// Every setting the function reads. It has its own database role and never asks for the project's own
// database address or its secret keys, which it could read (a test looks for their names).

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The project's address, set by Supabase: whose sign-ins are taken. */
export const projectUrl = required("SUPABASE_URL").replace(/\/$/, "");
/** The transaction pooler's address for the role servie_api. */
export const databaseUrl = required("SERVIE_DB_URL");
/** Signs the read-only "View as" sessions. */
export const signingKey = new TextEncoder().encode(required("SERVIE_SIGNING_KEY"));
/** Supabase advises one for each worker behind its pooler. */
export const connections = Number(Deno.env.get("SERVIE_DB_CONNECTIONS") || 1);
/** Pages that may call the function from a browser, separated by commas. */
export const origins = (Deno.env.get("SERVIE_ORIGINS") ?? "https://chuatzeyee.github.io").split(",").map((o) => o.trim());
/** A local stack: rate limits are off, and a test may set the clock. Never where sign-ins are real. */
export const testing = Deno.env.get("SERVIE_TEST") === "1" && projectUrl.startsWith("http://127.0.0.1");
/** Groq's key. Empty: the built-in versions do everything. */
export const groqKey = (Deno.env.get("GROQ_API_KEY") ?? "").trim();
