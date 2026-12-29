/**
 * Rapport journalier de consommation de carburant (lib/rapport-journalier.ts).
 *
 *   GET  /api/carburation/rapport-journalier   état des réservoirs et des pompes
 *                                              — tout compte connecté
 *   POST /api/carburation/rapport-journalier   clôture de la journée
 *                                              — comptes de CARBURATION_CLOTURE_USERS
 *
 * Les tables sont lues et écrites par le compte de service
 * (lib/formsolution-data.ts), jamais avec la session de l'utilisateur.
 */
import type { NextRequest } from "next/server";
import { currentUser, isAllowed } from "@/lib/auth";
import { DataConfigError, DataUpstreamError, InvalidRows, RewriteError, dataHostName } from "@/lib/formsolution-data";
import { json, sameOrigin } from "@/lib/http";
import { EtatModifie, InvalidCloture, cloturer, derniereCloture, lireEtat, parseCloture } from "@/lib/rapport-journalier";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CLOTURE_RIGHT = "CARBURATION_CLOTURE_USERS";

function failure(err: unknown): Response {
  if (err instanceof InvalidCloture || err instanceof InvalidRows) return json({ error: "bad_request", message: err.message }, 400);
  if (err instanceof EtatModifie) return json({ error: "conflict", message: err.message }, 409);
  if (err instanceof DataConfigError) return json({ error: "not_configured", message: err.message }, 503);
  if (err instanceof RewriteError) return json({ error: "write_failed", message: err.message, restored: err.restored }, 502);
  if (err instanceof DataUpstreamError) return json({ error: "upstream", message: err.message }, err.status);
  console.error("[rapport-journalier]", err);
  return json({ error: "server_error", message: err instanceof Error ? err.message : "Erreur inattendue." }, 500);
}

export async function GET(req: NextRequest): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  try {
    const etat = await lireEtat();
    return json({
      etat,
      derniereCloture: derniereCloture(),
      source: dataHostName(),
      user: { login: user.login, name: user.name, canClose: isAllowed(user, CLOTURE_RIGHT) },
    });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!isAllowed(user, CLOTURE_RIGHT)) {
    return json({ error: "forbidden", message: "Vous n'êtes pas autorisé à clôturer la journée carburant." }, 403);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "corps JSON attendu" }, 400);
  }
  try {
    const input = parseCloture(body);
    const result = await cloturer(input, { login: user.login, name: user.name });
    console.info(`[rapport-journalier] journée du ${input.date} clôturée par ${user.login}`);
    return json({ ...result, derniereCloture: derniereCloture() });
  } catch (err) {
    return failure(err);
  }
}
