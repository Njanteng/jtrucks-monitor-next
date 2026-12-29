/**
 * GET /api/factures/lignes?client=<nom>&code=<code>[&facture=<id>] — lignes de
 * jtrucks_facture de ce client : libres, ou réservées par le brouillon <id>.
 * Sans client : { resume, lignes } = lignes libres regroupées par client, et
 * ces lignes elles-mêmes (recherche sur tous leurs champs).
 */
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { sessionOf } from "@/lib/formsolution-data";
import { factureFailure, lignesClient, resumeLignes } from "@/lib/factures";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  if (!(await currentUser(req))) return json({ error: "unauthorized" }, 401);
  const q = req.nextUrl.searchParams;
  const nom = (q.get("client") || "").trim();
  const f = q.get("facture") || "";
  try {
    if (!nom) {
      const { groupes, lignes } = await resumeLignes(sessionOf(req.headers.get("cookie") || ""));
      return json({ resume: groupes, lignes });
    }
    const lignes = await lignesClient(sessionOf(req.headers.get("cookie") || ""), { nom, code: (q.get("code") || "").trim() }, /^\d{1,10}$/.test(f) ? Number(f) : null);
    return json({ lignes });
  } catch (err) {
    return factureFailure(err);
  }
}
