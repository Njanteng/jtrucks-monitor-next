/**
 * Un rapport enregistré (table FormSolution jtrucks_reports, lib/reports-store.ts).
 *
 *   GET    /api/reports/:id   tout compte connecté
 *   PUT    /api/reports/:id   FormSolution exige STUDIO_DATASOURCE_EDIT ; jamais un modèle fourni
 *   DELETE /api/reports/:id   idem
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { json, sameOrigin } from "@/lib/http";
import { parseReportInput } from "@/lib/reports";
import { deleteReport, getReport, reportFailure, updateReport } from "@/lib/reports-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function idOf(raw: string): number | null {
  return /^\d{1,10}$/.test(raw) ? Number(raw) : null;
}

export async function GET(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  if (!(await currentUser(req))) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  if (id === null) return json({ error: "not_found" }, 404);
  try {
    const report = await getReport(sessionOf(req.headers.get("cookie") || ""), id);
    return report ? json({ report }) : json({ error: "not_found" }, 404);
  } catch (err) {
    return reportFailure(err);
  }
}

export async function PUT(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  if (id === null) return json({ error: "not_found" }, 404);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "corps JSON attendu" }, 400);
  }
  const parsed = parseReportInput(body);
  if (!parsed.ok) return json({ error: "bad_request", message: parsed.error }, 400);
  try {
    const report = await updateReport(sessionOf(req.headers.get("cookie") || ""), id, parsed.value, user.login);
    return json({ report });
  } catch (err) {
    return reportFailure(err);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  if (id === null) return json({ error: "not_found" }, 404);
  try {
    await deleteReport(sessionOf(req.headers.get("cookie") || ""), id, user.login);
    return json({ ok: true });
  } catch (err) {
    return reportFailure(err);
  }
}
