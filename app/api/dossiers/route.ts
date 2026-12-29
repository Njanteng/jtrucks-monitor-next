/**
 * GET /api/dossiers — droit de l'utilisateur à modifier les dossiers depuis
 * le Monitor (autorisation FormSolution MANAGE_TASK_EDIT). Sert à afficher ou
 * non le bouton « Modifier le dossier » du panneau de détail.
 */
import type { NextRequest } from "next/server";
import { currentUser, TASK_AUTHORIZATION } from "@/lib/auth";
import { TARGET_HOST } from "@/lib/formsolution";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const user = await currentUser(req);
  if (!user) return json({ error: "unauthorized" }, 401);
  return json({ canEdit: user.canEditDossiers, autorisation: TASK_AUTHORIZATION, source: TARGET_HOST });
}
