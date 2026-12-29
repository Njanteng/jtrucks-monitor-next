/**
 * Un dossier FormSolution (lib/dossiers.ts).
 *
 *   GET  /api/dossiers/:uuid   en-tête, champs du datastore (protégés, copies FS) et journal
 *   POST /api/dossiers/:uuid   { changes: [{ path, valeur, attendu }] } → tâche SetValue, champ par champ
 *
 * Avec la session FormSolution de l'utilisateur ; écriture réservée à
 * l'autorisation MANAGE_TASK_EDIT, sur les dossiers terminés non archivés.
 */
import type { NextRequest } from "next/server";
import { currentUser, TASK_AUTHORIZATION } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { dossierFailure, isUuid, journalDossier, lireDossier, modifierDossier, parseChanges } from "@/lib/dossiers";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest, ctx: RouteContext<"/api/dossiers/[uuid]">): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  const { uuid } = await ctx.params;
  if (!isUuid(uuid)) return json({ error: "not_found", message: "Dossier introuvable." }, 404);
  try {
    const s = sessionOf(req.headers.get("cookie") || "");
    const [lu, journal] = await Promise.all([
      lireDossier(s, uuid),
      // Journal illisible (table absente…) : le dossier s'affiche quand même.
      journalDossier(s, uuid).catch((e: Error) => ({ error: e.message })),
    ]);
    return json({
      ...lu,
      journal: Array.isArray(journal) ? journal : [],
      journalErreur: Array.isArray(journal) ? "" : journal.error,
      canEdit: user.canEditDossiers,
      autorisation: TASK_AUTHORIZATION,
    });
  } catch (err) {
    return dossierFailure(err);
  }
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/dossiers/[uuid]">): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (!user.canEditDossiers) {
    return json({ error: "forbidden", message: `Votre compte FormSolution n'a pas l'autorisation ${TASK_AUTHORIZATION} nécessaire pour modifier un dossier.` }, 403);
  }
  const { uuid } = await ctx.params;
  if (!isUuid(uuid)) return json({ error: "not_found", message: "Dossier introuvable." }, 404);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request", message: "Corps JSON attendu." }, 400);
  }
  try {
    const changes = parseChanges(body);
    const r = await modifierDossier(sessionOf(req.headers.get("cookie") || ""), uuid, changes, user.login);
    return json(r);
  } catch (err) {
    return dossierFailure(err);
  }
}
