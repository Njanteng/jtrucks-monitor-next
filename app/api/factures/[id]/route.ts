/**
 * Un brouillon de facture (lib/factures.ts). Seul son auteur le modifie ou le supprime.
 *
 *   PUT    /api/factures/:id   remplace le brouillon (lignes réservées / libérées)
 *   DELETE /api/factures/:id   supprime le brouillon et libère ses lignes
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { deleteDraft, factureFailure, parseFactureInput, updateDraft } from "@/lib/factures";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function idOf(raw: string): number | null {
  return /^\d{1,10}$/.test(raw) ? Number(raw) : null;
}

export async function PUT(req: NextRequest, ctx: RouteContext<"/api/factures/[id]">): Promise<Response> {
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
  try {
    const facture = await updateDraft(sessionOf(req.headers.get("cookie") || ""), id, parseFactureInput(body), user.login);
    return json({ facture });
  } catch (err) {
    return factureFailure(err);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/factures/[id]">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  if (id === null) return json({ error: "not_found" }, 404);
  try {
    await deleteDraft(sessionOf(req.headers.get("cookie") || ""), id, user.login);
    return json({ ok: true });
  } catch (err) {
    return factureFailure(err);
  }
}
