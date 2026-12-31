/**
 * Suivi d'une facture émise (lib/factures-suivi.ts).
 *
 *   POST   /api/factures/:id/suivi                 nouvel événement (paiement, relance, litige, fin de litige, rejet)
 *   DELETE /api/factures/:id/suivi?evenement=<id>  supprime un événement saisi par erreur (son auteur)
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { factureFailure } from "@/lib/factures";
import { ajouterEvenement, parseEvenement, supprimerEvenement } from "@/lib/factures-suivi";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const idOf = (raw: string | null): number | null => (raw && /^\d{1,10}$/.test(raw) ? Number(raw) : null);

export async function POST(req: NextRequest, ctx: RouteContext<"/api/factures/[id]/suivi">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  if (id === null) return json({ error: "not_found" }, 404);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "Requête illisible." }, 400);
  }
  try {
    const evenement = await ajouterEvenement(sessionOf(req.headers.get("cookie") || ""), id, parseEvenement(body), user.login);
    return json({ evenement }, 201);
  } catch (err) {
    return factureFailure(err);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/factures/[id]/suivi">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const id = idOf((await ctx.params).id);
  const ev = idOf(req.nextUrl.searchParams.get("evenement"));
  if (id === null || ev === null) return json({ error: "not_found" }, 404);
  try {
    await supprimerEvenement(sessionOf(req.headers.get("cookie") || ""), id, ev, user.login);
    return json({ ok: true });
  } catch (err) {
    return factureFailure(err);
  }
}
