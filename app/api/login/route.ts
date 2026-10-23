/**
 * POST /api/login  { username, password }
 *
 * Le Basic Auth vers FormSolution est construit ici, côté serveur. Le cookie
 * de session FormSolution est réécrit (HttpOnly, SameSite=Lax, Secure) et un
 * cookie marqueur est posé pour la garde d'accès de proxy.ts.
 */
import type { NextRequest } from "next/server";
import {
  UPSTREAM_TIMEOUT_MS,
  isLocalHost,
  markerCookie,
  rewriteCookie,
  upstreamUrl,
} from "@/lib/formsolution";
import { clientIp, json, sameOrigin } from "@/lib/http";
import { hit, isLimited, reset } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FAILURES = 8;
const WINDOW_MS = 10 * 60_000;

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);

  const key = `login:${clientIp(req)}`;
  const limit = isLimited(key, MAX_FAILURES);
  if (limit.limited) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter) });
  }

  let body: { username?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const { username, password } = body ?? {};
  if (
    typeof username !== "string" || typeof password !== "string" ||
    !username || !password || username.length > 256 || password.length > 256
  ) {
    return json({ error: "bad_request" }, 400);
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl("/rest/auth/me", "?lang=fr"), {
      headers: {
        Accept: "application/json",
        Authorization: "Basic " + Buffer.from(`${username}:${password}`, "utf8").toString("base64"),
      },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[login] FormSolution injoignable :", err instanceof Error ? err.name : "erreur");
    return json({ error: "unavailable" }, 502);
  }

  if (upstream.status === 401 || upstream.status === 403) {
    hit(key, WINDOW_MS);
    return json({ error: "invalid_credentials" }, 401);
  }
  if (!upstream.ok) return json({ error: "unavailable" }, 502);

  let data: { account?: unknown } | null = null;
  try {
    data = await upstream.json();
  } catch {
    return json({ error: "unavailable" }, 502);
  }
  if (!data || !data.account) {
    hit(key, WINDOW_MS);
    return json({ error: "invalid_credentials" }, 401);
  }

  reset(key);
  const local = isLocalHost(req.headers.get("host"));
  const res = json(data, 200);
  for (const c of upstream.headers.getSetCookie()) res.headers.append("set-cookie", rewriteCookie(c, local));
  res.headers.append("set-cookie", markerCookie(local));
  return res;
}
