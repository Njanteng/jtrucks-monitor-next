/** Constantes et utilitaires communs aux routes qui parlent à FormSolution. */

export const TARGET_HOST = process.env.FORMSOLUTION_HOST || "gm.guichet.africa";
// "http" uniquement pour les tests locaux contre un faux serveur.
export const TARGET_PROTOCOL = process.env.FORMSOLUTION_PROTOCOL === "http" ? "http" : "https";
export const PORTAL_PREFIX = "/portal";
export const UPSTREAM_TIMEOUT_MS = 25_000;

/**
 * Cookie posé par NOTRE serveur après un login réussi. Il ne prouve rien
 * (la vraie session est celle de FormSolution) : il sert au proxy.ts à ne
 * pas servir le dashboard à un visiteur qui ne s'est jamais connecté.
 */
export const SESSION_MARKER = "jtm_session";

export function upstreamUrl(path: string, search = ""): string {
  return `${TARGET_PROTOCOL}://${TARGET_HOST}${PORTAL_PREFIX}${path}${search}`;
}

export function isLocalHost(host: string | null): boolean {
  const hostname = (host || "").split(":")[0];
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/** Cookie de FormSolution -> cookie accepté par le navigateur sur notre domaine. */
export function rewriteCookie(cookie: string, local: boolean): string {
  let c = cookie
    .replace(/;\s*Domain=[^;]*/gi, "")
    .replace(/Path=\/portal/gi, "Path=/")
    .replace(/;\s*SameSite=(Lax|Strict|None)/gi, "")
    .replace(/;\s*Secure/gi, "");
  if (!/;\s*HttpOnly/i.test(c)) c += "; HttpOnly";
  // Front et API sont sur la même origine : SameSite=Lax suffit (et protège mieux du CSRF).
  return `${c}; SameSite=Lax${local ? "" : "; Secure"}`;
}

export function markerCookie(local: boolean): string {
  return `${SESSION_MARKER}=1; Path=/; HttpOnly; SameSite=Lax${local ? "" : "; Secure"}`;
}

export function expiredCookie(name: string, local: boolean): string {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${local ? "" : "; Secure"}`;
}
