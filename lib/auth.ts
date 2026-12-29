/**
 * Identité de l'utilisateur côté serveur, pour les routes qui écrivent dans
 * les tables FormSolution (rapports enregistrés, rapport journalier…).
 *
 * Le Monitor n'a pas ses propres comptes : la session est celle de
 * FormSolution. On rejoue le cookie reçu sur /rest/auth/me ; le compte
 * renvoyé dit qui est connecté et à quels groupes il appartient. Résultat
 * gardé 60 s par cookie (empreinte SHA-256, jamais le cookie lui-même).
 *
 * Droits d'écriture : ceux de FormSolution. canEdit est vrai si le compte a
 * l'autorisation STUDIO_DATASOURCE_EDIT (renvoyée par /rest/auth/me) ; il ne
 * sert qu'à afficher ou masquer les boutons, car FormSolution refuse de
 * toute façon l'écriture d'une table à un compte qui ne l'a pas.
 */
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { UPSTREAM_TIMEOUT_MS, upstreamUrl } from "./formsolution";

export type CurrentUser = {
  login: string;
  name: string;
  /** Groupes, rôles et autorisations FormSolution (identifiants). */
  memberships: string[];
  canEdit: boolean;
  /** Droit de modifier les dossiers (tâche SetValue) : autorisation TASK_AUTHORIZATION. */
  canEditDossiers: boolean;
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

/** Autorisation FormSolution qui permet d'écrire dans les tables de données. */
export const WRITE_AUTHORIZATION = "STUDIO_DATASOURCE_EDIT";
/** Autorisation FormSolution des tâches planifiées : modifier un dossier depuis le Monitor. */
export const TASK_AUTHORIZATION = "MANAGE_TASK_EDIT";

function toUser(data: Record<string, unknown>): CurrentUser | null {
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
  const has = (a: string) => memberships.some((m) => m.toUpperCase() === a);
  return { login, name, memberships: [...new Set(memberships)], canEdit: has(WRITE_AUTHORIZATION), canEditDossiers: has(TASK_AUTHORIZATION) };
}

/** Utilisateur connecté, ou null si la session FormSolution est absente ou expirée. */
export async function currentUser(req: NextRequest): Promise<CurrentUser | null> {
  const cookie = req.headers.get("cookie");
  if (!cookie) return null;
  const key = createHash("sha256").update(cookie).digest("hex");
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
    if (res.ok) user = toUser((await res.json()) as Record<string, unknown>);
  } catch {
    return null; // FormSolution injoignable : pas d'écriture possible, pas de mise en cache
  }
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: now, user });
  return user;
}
