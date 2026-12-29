/**
 * Rapports enregistrés (table FormSolution jtrucks_reports, lib/reports-store.ts),
 * lus et écrits avec la session FormSolution de l'utilisateur.
 *
 *   GET  /api/reports   liste (modèles fournis + rapports partagés) — tout compte connecté
 *   POST /api/reports   création — FormSolution exige STUDIO_DATASOURCE_EDIT
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { json, sameOrigin } from "@/lib/http";
import { parseReportInput } from "@/lib/reports";
import { createReport, listReports, reportFailure } from "@/lib/reports-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  try {
    const reports = await listReports(sessionOf(req.headers.get("cookie") || ""), user.canEdit);
    return json({ reports, user: { login: user.login, name: user.name, canEdit: user.canEdit } });
  } catch (err) {
    return reportFailure(err);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "corps JSON attendu" }, 400);
  }
  const parsed = parseReportInput(body);
  if (!parsed.ok) return json({ error: "bad_request", message: parsed.error }, 400);
  try {
    const report = await createReport(sessionOf(req.headers.get("cookie") || ""), parsed.value, user.login);
    return json({ report }, 201);
  } catch (err) {
    return reportFailure(err);
  }
}
