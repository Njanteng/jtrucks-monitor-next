/**
 * Identité de l'utilisateur côté serveur, pour les routes qui écrivent dans
 * la base du Monitor (rapports enregistrés…).
 *
 * Le Monitor n'a pas ses propres comptes : la session est celle de
 * FormSolution. On rejoue le cookie reçu sur /rest/auth/me ; le compte
 * renvoyé dit qui est connecté et à quels groupes il appartient. Résultat
 * gardé 60 s par cookie (empreinte SHA-256, jamais le cookie lui-même).
 *
 * Droits d'édition : REPORT_EDITORS = liste séparée par des virgules
 * d'identifiants de connexion ou d'autorisations FormSolution
 * (ex. "lucav,jdupont" ou "ADMIN_VIEW_EDIT"). « * » = tout compte connecté.
 * Vide = personne (sauf en local, pour développer). /rest/auth/me ne
 * renvoie PAS les groupes (SRV_…) : ils ne peuvent pas servir ici tant
 * que FormSolution ne les expose pas.
 */
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { UPSTREAM_TIMEOUT_MS, isLocalHost, upstreamUrl } from "./formsolution";

export type CurrentUser = {
  login: string;
  name: string;
  /** Groupes, rôles et autorisations FormSolution (identifiants). */
  memberships: string[];
  canEdit: boolean;
  /** Requête reçue sur localhost (développement). */
  local: boolean;
};

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; user: CurrentUser | null }>();

function idsOf(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(idsOf);
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    return [o.id, o.name, o.code, o.login].filter((v): v is string => typeof v === "string" && v !== "");
  }
  return [];
}

function rulesOf(envName: string): string[] {
  return (process.env[envName] || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function matches(login: string, memberships: string[], rules: string[], local: boolean): boolean {
  const mine = new Set([login, ...memberships].map((s) => s.toLowerCase()));
  return rules.includes("*") || rules.some((r) => mine.has(r)) || (local && rules.length === 0);
}

/**
 * Droit défini par une variable d'environnement au même format que
 * REPORT_EDITORS (identifiants ou autorisations, « * », vide = personne
 * sauf en local).
 */
export function isAllowed(user: CurrentUser, envName: string): boolean {
  return matches(user.login, user.memberships, rulesOf(envName), user.local);
}

function toUser(data: Record<string, unknown>, local: boolean): CurrentUser | null {
  const account = data.account as Record<string, unknown> | undefined;
  if (!account || typeof account !== "object") return null;
  // /rest/auth/me : account = { id (numérique), name (identifiant de connexion), fullName, email… }
  const login = String(account.name ?? account.login ?? account.username ?? "").trim();
  if (!login) return null;
  const name = String(account.fullName ?? account.fullname ?? login);
  const memberships = [
    ...idsOf(account.groups),
    ...idsOf(account.group),
    ...idsOf(account.roles),
    ...idsOf(account.authorizations),
    ...idsOf(data.authorizations),
  ];
  const unique = [...new Set(memberships)];
  return { login, name, memberships: unique, canEdit: matches(login, unique, rulesOf("REPORT_EDITORS"), local), local };
}

/** Utilisateur connecté, ou null si la session FormSolution est absente ou expirée. */
export async function currentUser(req: NextRequest): Promise<CurrentUser | null> {
  const cookie = req.headers.get("cookie");
  if (!cookie) return null;
  const local = isLocalHost(req.headers.get("host"));
  const key = createHash("sha256").update(cookie).digest("hex") + (local ? ":l" : "");
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.user;

  let user: CurrentUser | null = null;
  try {
    const res = await fetch(upstreamUrl("/rest/auth/me", "?lang=fr"), {
      headers: { Accept: "application/json", Cookie: cookie },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (res.ok) user = toUser((await res.json()) as Record<string, unknown>, local);
  } catch {
    return null; // FormSolution injoignable : pas d'écriture possible, pas de mise en cache
  }
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: now, user });
  return user;
}
