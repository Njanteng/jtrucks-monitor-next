/**
 * Proxy FormSolution (lecture seule) :
 *
 *   GET /api/<chemin autorisé>  ->  https://<FORMSOLUTION_HOST>/portal/<chemin>
 *
 * Seules les routes réellement utilisées par le dashboard sont relayées
 * (liste blanche) ; tout le reste répond 404/405. Le login passe par
 * /api/login, jamais par ce proxy.
 */
import type { NextRequest } from "next/server";
import {
  SESSION_MARKER,
  UPSTREAM_TIMEOUT_MS,
  expiredCookie,
  isLocalHost,
  rewriteCookie,
  upstreamUrl,
} from "@/lib/formsolution";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_PATHS = [
  /^\/rest\/view\/[A-Za-z0-9_.-]+\/query$/, // vues de données du dashboard
  /^\/rest\/auth\/me$/, // vérification de session
  // Liste des cuves (stock carburant). Seule requête nommée relayée :
  // les autres requêtes nommées restent bloquées.
  /^\/rest\/execute\/default\/liste_des_cuves$/,
  // Référentiels lus directement dans les tables (onglet Exploitation et
  // tout le Monitor) : véhicules et personnel. Lecture seule (GET).
  /^\/rest\/execute\/_\/data\/public\/(jtrucks_vehicules|jtrucks_employes)$/,
];

const SKIP_RESPONSE_HEADERS = new Set([
  "set-cookie",
  "content-encoding", // fetch a déjà décompressé le corps
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
]);

export async function GET(req: NextRequest): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.slice("/api".length);
  // 404 (et non 403) : le client interprète 401/403 comme "session expirée".
  if (!ALLOWED_PATHS.some((re) => re.test(path))) return json({ error: "not_found" }, 404);

  const headers: Record<string, string> = {
    Accept: req.headers.get("accept") || "application/json",
    "User-Agent": req.headers.get("user-agent") || "Mozilla/5.0",
  };
  const cookie = req.headers.get("cookie");
  if (cookie) headers["Cookie"] = cookie;

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl(path, url.search), {
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    console.error(`[proxy] FormSolution : ${timeout ? "délai dépassé" : "injoignable"}`);
    return json({ error: timeout ? "upstream_timeout" : "upstream_unavailable" }, timeout ? 504 : 502);
  }

  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIP_RESPONSE_HEADERS.has(key.toLowerCase())) out.set(key, value);
  });
  out.set("Cache-Control", "no-store");

  const local = isLocalHost(req.headers.get("host"));
  for (const c of upstream.headers.getSetCookie()) out.append("set-cookie", rewriteCookie(c, local));
  // Session expirée côté FormSolution : on retire aussi le marqueur d'accès.
  if (upstream.status === 401 || upstream.status === 403) {
    out.append("set-cookie", expiredCookie(SESSION_MARKER, local));
  }

  const noBody = upstream.status === 204 || upstream.status === 304;
  return new Response(noBody ? null : upstream.body, { status: upstream.status, headers: out });
}
