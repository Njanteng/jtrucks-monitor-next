/**
 * POST /api/factures/:id/emettre — émission définitive d'un brouillon par son
 * auteur : numéro attribué (compteur du client), lignes marquées de la
 * référence, facture figée (lib/factures.ts).
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { emettre, factureFailure } from "@/lib/factures";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest, ctx: RouteContext<"/api/factures/[id]/emettre">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const raw = (await ctx.params).id;
  if (!/^\d{1,10}$/.test(raw)) return json({ error: "not_found" }, 404);
  try {
    const facture = await emettre(sessionOf(req.headers.get("cookie") || ""), Number(raw), user.login, user.name);
    return json({ facture });
  } catch (err) {
    return factureFailure(err);
  }
}
