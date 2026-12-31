/**
 * Factures établies dans le Monitor (lib/factures.ts).
 *
 *   GET  /api/factures   factures (brouillons et émises) + clients, banques, unités
 *                        + suivi des factures émises (événements)
 *   POST /api/factures   nouveau brouillon (réserve ses lignes dans jtrucks_facture)
 *
 * Lecture et écriture avec la session FormSolution de l'utilisateur : c'est
 * FormSolution qui accepte ou refuse (droit STUDIO_DATASOURCE_EDIT).
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { TARGET_HOST } from "@/lib/formsolution";
import { sessionOf } from "@/lib/formsolution-data";
import { createDraft, factureFailure, lireReferentiels, listFactures, parseFactureInput } from "@/lib/factures";
import { lireSuivi } from "@/lib/factures-suivi";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  try {
    const s = sessionOf(req.headers.get("cookie") || "");
    const [factures, referentiels, suivi] = await Promise.all([listFactures(s), lireReferentiels(s), lireSuivi(s)]);
    return json({ factures, referentiels, suivi, source: TARGET_HOST, user: { login: user.login, name: user.name, canEdit: user.canEdit } });
  } catch (err) {
    return factureFailure(err);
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
    return json({ error: "bad_request", message: "Requête illisible." }, 400);
  }
  try {
    const facture = await createDraft(sessionOf(req.headers.get("cookie") || ""), parseFactureInput(body), user.login);
    return json({ facture }, 201);
  } catch (err) {
    return factureFailure(err);
  }
}
