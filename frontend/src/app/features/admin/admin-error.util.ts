/** Backend 422s (FastAPI/Pydantic validation) send `detail` as an array of
 * `{loc, msg, type}` objects, not a string -- join their `msg`s so the UI never
 * shows `[object Object]`. Custom `HTTPException`s (403, 404, 409, ...) still
 * send a plain string, which passes through unchanged. Shared by every /admin
 * tab that surfaces a server error message verbatim. */
export function parseErrorDetail(err: unknown): string | undefined {
  const detail = (err as { error?: { detail?: unknown } })?.error?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((d) => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : null))
      .filter((m): m is string => m !== null);
    return msgs.length ? msgs.join('; ') : undefined;
  }
  return undefined;
}
