// backend/app/routes/ticket_insight.py
import { openAi } from "../../ai/provider.ts";
import { clock } from "../../shared/clock.ts";
import { afterwards, type Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { ticketWords } from "../../shared/profile.ts";
import { settings } from "../../shared/settings.ts";
import { DATASETS } from "../../shared/ticket_dates.ts";
import { digest } from "./digest.ts";
import { readInsight, readQuery } from "./insight.ts";
import { summary } from "./summary.ts";

export const routes: Routes = {
  "GET /api/tickets/insight": async ({ db, query }) => ok((await readInsight(db, readQuery(query))).insight),

  // The AI service writes from the digest; without it the answer is the short built-in summary.
  "POST /api/tickets/analyse": async ({ db, query, request }) => {
    const { insight, cut } = await readInsight(db, readQuery(query));
    if (!insight.totals.total) refuse(400, "No tickets in this range to analyse. Choose another period");
    const words = ticketWords(await settings(db));
    const source = (query.scope ? [query.scope] : DATASETS).map((dataset) => words[`${dataset}_source`]).join(" and ");
    const { now } = await clock(db);
    const ai = await openAi(db, request);
    return afterwards(async (again) => {
      const { by, value, failure } = await ai.summary(again, digest(insight, source, cut), summary(insight, cut), source);
      if (failure) console.warn("AI ticket analysis failed, using the built-in summary:", failure);
      return ok({ analysis: value, provider: by, generated_at: now });
    });
  },
};
