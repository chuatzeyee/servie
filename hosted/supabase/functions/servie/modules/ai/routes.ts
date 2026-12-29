// The setting that turns the AI service on for an organisation: it names the provider and says what is
// sent, and turning it on means agreeing to that notice (ai/setting.ts).
import { aiState, NOTICE, setAi } from "../../ai/setting.ts";
import type { Nothing } from "../../contract/types.ts";
import { logAction } from "../../shared/audit.ts";
import type { Route } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import type { AiIn, endpoints as described } from "./endpoints.ts";

export { endpoints } from "./endpoints.ts";

interface Inputs {
  "GET /api/ai": { path: Nothing; query: Nothing; body: undefined };
  "PUT /api/ai": { path: Nothing; query: Nothing; body: AiIn };
}

const payload = async (db: Db) => ({ ...await aiState(db), notice: NOTICE });

export const routes: { [K in keyof typeof described]: Route<Inputs[K]> } = {
  "GET /api/ai": async ({ db }) => ok(await payload(db)),

  "PUT /api/ai": async ({ db, user, body }) => {
    if (body.on && body.notice !== NOTICE.version) refuse(409, "Read what is sent, and to whom, before turning this on");
    const before = await aiState(db);
    if (before.on !== body.on) {
      await setAi(db, body.on);
      await logAction(db, user.id, body.on ? "ai_on" : "ai_off", "setting", null, { provider: NOTICE.provider, notice: NOTICE.version });
    }
    return ok(await payload(db));
  },
};
