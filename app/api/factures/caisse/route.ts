/**
 * GET /api/factures/caisse?piece=<numéro> — la pièce de caisse est-elle un
 * versement exécuté dans jtrucks_caisse ? (contrôle de l'avance, comme le module)
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { factureFailure, pieceCaisseValide } from "@/lib/factures";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  if (!(await currentUser(req))) return json({ error: "unauthorized" }, 401);
  const piece = (req.nextUrl.searchParams.get("piece") || "").trim().slice(0, 50);
  if (!piece) return json({ error: "bad_request", message: "numéro de pièce manquant" }, 400);
  try {
    return json({ piece, valide: await pieceCaisseValide(sessionOf(req.headers.get("cookie") || ""), piece) });
  } catch (err) {
    return factureFailure(err);
  }
}
