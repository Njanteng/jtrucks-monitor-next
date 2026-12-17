/**
 * Rapports enregistrés (base SQLite du Monitor, lib/db.ts).
 *
 *   GET  /api/reports   liste (modèles fournis + rapports partagés) — tout compte connecté
 *   POST /api/reports   création — comptes de REPORT_EDITORS (lib/auth.ts)
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, sameOrigin } from "@/lib/http";
import { parseReportInput, toApi, type ReportRow } from "@/lib/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const rows = db()
    .prepare("SELECT * FROM reports ORDER BY is_template DESC, module, name COLLATE NOCASE")
    .all() as ReportRow[];
  return json({ reports: rows.map(toApi), user: { login: user.login, name: user.name, canEdit: user.canEdit } });
}

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!user.canEdit) return json({ error: "forbidden", message: "Vous n'êtes pas autorisé à créer des rapports." }, 403);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "corps JSON attendu" }, 400);
  }
  const parsed = parseReportInput(body);
  if (!parsed.ok) return json({ error: "bad_request", message: parsed.error }, 400);
  const r = parsed.value;
  const row = db()
    .prepare(
      `INSERT INTO reports (name, module, description, definition, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING *`
    )
    .get(r.name, r.module, r.description, JSON.stringify(r.definition), user.login, user.login) as ReportRow;
  return json({ report: toApi(row) }, 201);
}
