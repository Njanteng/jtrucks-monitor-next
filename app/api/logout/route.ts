/** POST /api/logout — efface tous les cookies de session côté navigateur. */
import type { NextRequest } from "next/server";
import { expiredCookie, isLocalHost } from "@/lib/formsolution";
import { json, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const local = isLocalHost(req.headers.get("host"));
  const res = json({ ok: true });
  for (const { name } of req.cookies.getAll()) res.headers.append("set-cookie", expiredCookie(name, local));
  return res;
}
