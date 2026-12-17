/**
 * Un rapport enregistré.
 *
 *   GET    /api/reports/:id   tout compte connecté
 *   PUT    /api/reports/:id   comptes de REPORT_EDITORS ; jamais un modèle fourni
 *   DELETE /api/reports/:id   idem
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, sameOrigin } from "@/lib/http";
import { parseReportInput, toApi, type ReportRow } from "@/lib/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function find(id: string): ReportRow | null {
  if (!/^\d{1,10}$/.test(id)) return null;
  return (db().prepare("SELECT * FROM reports WHERE id = ?").get(Number(id)) as ReportRow | undefined) ?? null;
}

export async function GET(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  if (!(await currentUser(req))) return json({ error: "unauthorized" }, 401);
  const row = find((await ctx.params).id);
  return row ? json({ report: toApi(row) }) : json({ error: "not_found" }, 404);
}

/** Contrôles communs à PUT et DELETE : session, droit d'édition, rapport modifiable. */
async function editable(req: NextRequest, id: string) {
  if (!sameOrigin(req)) return { error: json({ error: "forbidden" }, 403) };
  const user = await currentUser(req);
  if (!user) return { error: json({ error: "unauthorized" }, 401) };
  if (!user.canEdit) return { error: json({ error: "forbidden", message: "Vous n'êtes pas autorisé à modifier les rapports." }, 403) };
  const row = find(id);
  if (!row) return { error: json({ error: "not_found" }, 404) };
  if (row.is_template === 1) return { error: json({ error: "forbidden", message: "Un modèle fourni ne se modifie pas : enregistrez une copie." }, 403) };
  return { user, row };
}

export async function PUT(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  const check = await editable(req, (await ctx.params).id);
  if (check.error) return check.error;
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
      `UPDATE reports SET name = ?, module = ?, description = ?, definition = ?, updated_by = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? RETURNING *`
    )
    .get(r.name, r.module, r.description, JSON.stringify(r.definition), check.user.login, check.row.id) as ReportRow;
  return json({ report: toApi(row) });
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/reports/[id]">): Promise<Response> {
  const check = await editable(req, (await ctx.params).id);
  if (check.error) return check.error;
  db().prepare("DELETE FROM reports WHERE id = ?").run(check.row.id);
  return json({ ok: true });
}
