// backend/app/routes/profile.py: what the sign-in page and the request form need, and the logo.
import { Buffer } from "node:buffer";
import values from "../../contract/values.json" with { type: "json" };
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { isWholeImage, sniffImage } from "../../shared/images.ts";
import { readCapped } from "../../shared/input.ts";
import { approver } from "../../shared/profile.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";

const LOGO_ID = 1;  // one row for each organisation
const MAX_LOGO_BYTES = 1024 * 1024;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

async function etagOf(data: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return `"${[...hash.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
}

export const routes: Routes = {
  "GET /api/profile": async ({ db }) => {
    const s = await settings(db);
    const logo = await db.value(sql`select 1 from org_logo`);
    return ok({
      name: s.org_name,
      short_name: s.short_name,
      division: s.division,
      email_label: values.org_defaults.email_label,
      title_label: values.org_defaults.title_label,
      approver: approver(s),
      timezone: s.timezone,
      fy_start_month: s.fy_start_month,
      banner: s.banner,
      email_domains: s.email_domains,
      ...values.request_examples,
      has_logo: logo !== undefined,
      setup_needed: false,  // an organisation is registered whole
    });
  },

  "GET /api/profile/logo": async ({ db, request }) => {
    const logo = await db.one<{ mime: string; data: Uint8Array }>(sql`select mime, data from org_logo where id = ${LOGO_ID}`);
    if (!logo) refuse(404, "No logo");
    const data = new Uint8Array(logo.data);
    const headers = {
      "cache-control": "no-cache",  // kept, but checked each time: a new logo shows at once
      etag: await etagOf(data),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    };
    if (request.headers.get("if-none-match") === headers.etag) return new Response(null, { status: 304, headers });
    return new Response(data, { headers: { ...headers, "content-type": logo.mime } });
  },

  "PUT /api/profile/logo": async ({ db, user, request }) => {
    const data = await readCapped(request, MAX_LOGO_BYTES, "The logo can be at most 1 MB. Choose a smaller one");
    const mime = sniffImage(data);
    if (!mime || !LOGO_TYPES.includes(mime)) refuse(415, "Use a PNG, JPEG or WebP image");
    if (!isWholeImage(data, mime)) refuse(422, "This image is damaged or incomplete. Choose another");
    await db.run(sql`insert into org_logo (id, mime, data) values (${LOGO_ID}, ${mime}, ${Buffer.from(data)})
                     on conflict (org_id, id) do update set mime = excluded.mime, data = excluded.data`);
    await logAction(db, user.id, "setting_update", "setting", null, { after: { logo: { mime, bytes: data.length } } });
    return ok({ has_logo: true });
  },

  "DELETE /api/profile/logo": async ({ db, user }) => {
    const logo = await db.one<{ mime: string; bytes: number }>(
      sql`delete from org_logo where id = ${LOGO_ID} returning mime, octet_length(data) as bytes`);
    if (!logo) refuse(404, "There is no uploaded logo to remove");
    await logAction(db, user.id, "setting_update", "setting", null, { before: { logo } });
    return ok({ has_logo: false });
  },
};
