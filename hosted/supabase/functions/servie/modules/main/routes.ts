// backend/app/main.py
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";

export const routes: Routes = {
  "GET /api/health": () => Promise.resolve(ok({ status: "ok" })),
};
