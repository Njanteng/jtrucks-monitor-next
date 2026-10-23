import type { NextRequest } from "next/server";

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0] : req.headers.get("x-real-ip") || "unknown").trim();
}

/** Protection CSRF des POST : si le navigateur envoie Origin, il doit être le nôtre. */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // clients non-navigateur (curl, tests)
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}
