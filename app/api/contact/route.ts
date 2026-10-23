/**
 * POST /api/contact — envoie le formulaire de contact par e-mail (Resend).
 * Variables : RESEND_API_KEY, CONTACT_TO_EMAIL, CONTACT_FROM_EMAIL (optionnelle).
 * Sans configuration, répond 503 (le formulaire affiche une erreur claire).
 */
import type { NextRequest } from "next/server";
import { clientIp, json, sameOrigin } from "@/lib/http";
import { hit, isLimited } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX = { firstname: 100, lastname: 100, email: 200, phone: 50, company: 150, subject: 100, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function field(body: Record<string, unknown>, k: keyof typeof MAX): string {
  const v = body[k];
  return typeof v === "string" ? v.trim().slice(0, MAX[k]) : "";
}

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);

  const key = `contact:${clientIp(req)}`;
  if (isLimited(key, 5).limited) return json({ error: "rate_limited" }, 429);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }

  // Champ piège ("website") : invisible pour un humain, rempli par les robots.
  if (typeof body.website === "string" && body.website.trim()) return json({ ok: true });

  const data = {
    firstname: field(body, "firstname"),
    lastname: field(body, "lastname"),
    email: field(body, "email"),
    phone: field(body, "phone"),
    company: field(body, "company"),
    subject: field(body, "subject"),
    message: field(body, "message"),
  };
  if (!data.firstname || !data.lastname || !EMAIL_RE.test(data.email) || !data.message) {
    return json({ error: "invalid" }, 400);
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.CONTACT_TO_EMAIL;
  if (!apiKey || !to) {
    console.error("[contact] RESEND_API_KEY / CONTACT_TO_EMAIL non configurés");
    return json({ error: "not_configured" }, 503);
  }

  hit(key, 60 * 60_000);

  const clean = (s: string) => s.replace(/[\r\n]+/g, " "); // pas d'injection d'en-têtes
  const text = [
    `Nom : ${data.firstname} ${data.lastname}`,
    `Email : ${data.email}`,
    `Téléphone : ${data.phone || "-"}`,
    `Entreprise : ${data.company || "-"}`,
    `Sujet : ${data.subject || "-"}`,
    "",
    data.message,
  ].join("\n");

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.CONTACT_FROM_EMAIL || "JTrucks Monitor <onboarding@resend.dev>",
        to: to.split(",").map((s) => s.trim()).filter(Boolean),
        reply_to: data.email,
        subject: clean(`[JTrucks] ${data.subject || "Contact"} — ${data.firstname} ${data.lastname}`),
        text,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      console.error("[contact] Resend a répondu", resp.status);
      return json({ error: "send_failed" }, 502);
    }
  } catch {
    return json({ error: "send_failed" }, 502);
  }
  return json({ ok: true });
}
