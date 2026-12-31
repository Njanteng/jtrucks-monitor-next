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

/* ───────── Messages d'erreur montrés à l'utilisateur ───────── */

/**
 * Un message qui nomme une table, un portail, un droit ou un code HTTP n'est
 * pas pour l'utilisateur : il est remplacé par un message générique, et le
 * texte d'origine part dans `detail` (repliable à l'écran, pour le support).
 */
const TECHNICAL = /jtrucks_|guichet\.africa|citizen-developer|form ?solution|form ?services?|\bstudio\b|STUDIO_|MANAGE_|\bHTTP\b|\brest\/|\btables?\b|\bcolonnes?\b|set_value|datastore|\bcollection\b|\bJSON\b|liste_des_cuves|_periode\b/i;

export function isTechnicalMessage(message: string): boolean {
  return TECHNICAL.test(message);
}

export function genericMessage(status: number): string {
  if (status === 400) return "L'opération est refusée : une des données envoyées n'est pas acceptée.";
  if (status === 401) return "Votre session a expiré : reconnectez-vous.";
  if (status === 403) return "Vous n'avez pas les droits nécessaires pour cette opération.";
  if (status === 404) return "L'élément demandé est introuvable.";
  if (status === 409) return "Les données ont changé entre-temps : actualisez puis réessayez.";
  return "Le service est momentanément indisponible. Réessayez dans un instant ; si le problème persiste, contactez l'administrateur.";
}

/** Réponse d'erreur : message lisible, détail technique à part s'il y en a un. */
export function errorJson(error: string, message: string | undefined, status: number, extra: Record<string, unknown> = {}): Response {
  const text = (message || "").trim();
  if (!text) return json({ error, message: genericMessage(status), ...extra }, status);
  // Erreur imprévue (server_error) : toujours technique (ex. « EROFS: read-only file system »).
  if (error !== "server_error" && !isTechnicalMessage(text)) return json({ error, message: text, ...extra }, status);
  return json({ error, message: genericMessage(status), detail: text, ...extra }, status);
}

/** Échec d'une écriture en plusieurs temps : dit si tout a été remis en état. */
export function writeFailedJson(message: string, restored: boolean): Response {
  return json({
    error: "write_failed",
    message: restored
      ? "L'enregistrement a échoué ; rien n'a été modifié. Réessayez dans un instant."
      : "L'enregistrement a échoué et n'a pas pu être entièrement annulé : contactez l'administrateur.",
    detail: message,
    restored,
  }, 502);
}
