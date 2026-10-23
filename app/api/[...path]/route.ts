/**
 * Proxy FormSolution — remplace server/proxy.js.
 *
 *   /api/*  ->  https://<FORMSOLUTION_HOST>/portal/*
 *
 * Réécrit les Set-Cookie de FormSolution (Domain retiré, Path "/", Secure +
 * SameSite=None en prod) pour que le navigateur stocke le cookie de session
 * et que le login unique (public/assets/js/api/session.js) fonctionne.
 */
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TARGET_HOST = process.env.FORMSOLUTION_HOST || "gm.guichet.africa";
const TARGET_PORTAL_PREFIX = "/portal";
const API_PREFIX = "/api";

function isLocalHost(host: string | null): boolean {
  const hostname = (host || "").split(":")[0];
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function rewriteCookie(cookie: string, local: boolean): string {
  const c = cookie
    .replace(/;\s*Domain=[^;]*/gi, "")
    .replace(/Path=\/portal/gi, "Path=/")
    .replace(/;\s*SameSite=(Lax|Strict|None)/gi, "")
    .replace(/;\s*Secure/gi, "");
  // Prod (Vercel = HTTPS) : toujours Secure + SameSite=None ensemble.
  return (local ? `${c}; SameSite=Lax` : `${c}; SameSite=None; Secure`).trim();
}

const SKIP_RESPONSE_HEADERS = new Set([
  "set-cookie",
  "content-encoding", // fetch a déjà décompressé le corps
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
]);

async function handler(req: NextRequest): Promise<Response> {
  const url = new URL(req.url);
  const targetPath = url.pathname.slice(API_PREFIX.length) || "/";
  if (targetPath.includes("..")) return new Response("Bad request", { status: 400 });

  const targetUrl = `https://${TARGET_HOST}${TARGET_PORTAL_PREFIX}${targetPath}${url.search}`;

  const headers: Record<string, string> = {
    Accept: req.headers.get("accept") || "application/json",
    "Content-Type": req.headers.get("content-type") || "application/json",
    "User-Agent": req.headers.get("user-agent") || "Mozilla/5.0",
  };
  // Authorization : uniquement présent sur l'appel de login (doLogin).
  const auth = req.headers.get("authorization");
  if (auth) headers["Authorization"] = auth;
  const cookie = req.headers.get("cookie");
  if (cookie) headers["Cookie"] = cookie;

  const hasBody = !["GET", "HEAD"].includes(req.method);

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[proxy] Erreur vers FormSolution : ${message}`);
    return new Response(`Proxy error: ${message}`, {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIP_RESPONSE_HEADERS.has(key.toLowerCase())) out.set(key, value);
  });
  const local = isLocalHost(req.headers.get("host"));
  for (const c of upstream.headers.getSetCookie()) out.append("set-cookie", rewriteCookie(c, local));

  const noBody = upstream.status === 204 || upstream.status === 304;
  return new Response(noBody ? null : upstream.body, { status: upstream.status, headers: out });
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
