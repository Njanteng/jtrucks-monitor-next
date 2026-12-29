/**
 * Accès aux TABLES de données FormSolution (base `data`, schéma `public`) par
 * un compte de service, côté serveur uniquement.
 *
 * Les tables vivent sur FORMSOLUTION_DATA_HOST (défaut : FORMSOLUTION_HOST) :
 * on peut ainsi développer sur citizen-developer.guichet.online pendant que
 * les utilisateurs se connectent ailleurs. Le compte (FORMSOLUTION_DATA_USER /
 * FORMSOLUTION_DATA_PASSWORD) doit avoir le droit STUDIO_DATASOURCE_EDIT.
 *
 * Endpoints du portail (docs : passation « accès aux données FormSolution ») :
 *   lecture    GET    /portal/rest/execute/_/data/public/<table>?firstrow=1&maxrows=N
 *   structure  GET    /portal/rest/datacollection/_/data/public/<table>
 *   vidage     DELETE /portal/rest/execute/_/data/public/<table>
 *   insertion  POST   /portal/rest/execute/data/public/<table>   (sans « _/ »)
 *
 * L'API ne sait ni modifier ni supprimer UNE ligne : rewriteTable() lit toute
 * la table, calcule la nouvelle version, sauvegarde l'ancienne sur disque,
 * vide la table, réinsère, relit pour vérifier, et restaure la sauvegarde si
 * quelque chose échoue. Pas de transaction : réservé aux petites tables.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TARGET_HOST, TARGET_PROTOCOL, UPSTREAM_TIMEOUT_MS } from "./formsolution";

export type ColumnType = "STRING" | "INTEGER" | "DOUBLE" | "BOOLEAN" | "DATE" | "DATETIME" | "TIME" | "OTHER" | string;
export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;
export type Column = { name: string; type: ColumnType };
export type Field = Column & { size?: number; primaryKey: boolean; nullable: boolean };
export type Table = { columns: Column[]; rows: Row[] };

/** Plus grande table que rewriteTable() accepte de réécrire. */
const MAX_REWRITE_ROWS = 500;
const INSERT_CHUNK = 50;

export class DataConfigError extends Error {}
export class DataUpstreamError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

function dataHost(): string {
  return process.env.FORMSOLUTION_DATA_HOST || TARGET_HOST;
}

function baseUrl(): string {
  return `${TARGET_PROTOCOL}://${dataHost()}/portal`;
}

function credentials(): { user: string; password: string } {
  const user = process.env.FORMSOLUTION_DATA_USER || "";
  const password = process.env.FORMSOLUTION_DATA_PASSWORD || "";
  if (!user || !password) {
    throw new DataConfigError(
      "Compte de service FormSolution non configuré (FORMSOLUTION_DATA_USER / FORMSOLUTION_DATA_PASSWORD).",
    );
  }
  return { user, password };
}

/** Nom de table accepté (évite toute injection dans le chemin). */
function tablePath(table: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(table)) throw new DataConfigError(`Nom de table invalide : ${table}`);
  return `data/public/${table}`;
}

/* ───────── Session du compte de service ───────── */

type Session = { cookie: string; csrf: string };
let session: Session | null = null;
let loggingIn: Promise<Session> | null = null;

/** « a=1; Path=/…, b=2; … » → « a=1; b=2 », fusionné avec le jar existant. */
function mergeCookies(jar: string, setCookies: string[]): string {
  const map = new Map<string, string>();
  for (const part of jar.split(/;\s*/).filter(Boolean)) {
    const i = part.indexOf("=");
    if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  }
  for (const c of setCookies) {
    const first = c.split(";")[0];
    const i = first.indexOf("=");
    if (i > 0) map.set(first.slice(0, i).trim(), first.slice(i + 1));
  }
  return [...map].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function login(): Promise<Session> {
  const { user, password } = credentials();
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/rest/auth/me?lang=fr`, {
      headers: {
        Accept: "application/json",
        Authorization: "Basic " + Buffer.from(`${user}:${password}`).toString("base64"),
        "X-CSRF-Token": "Fetch",
      },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    throw new DataUpstreamError(`FormSolution (${dataHost()}) injoignable.`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new DataUpstreamError("Le compte de service FormSolution est refusé (identifiants ou droits).", 502);
  }
  if (!res.ok) throw new DataUpstreamError(`Connexion du compte de service : HTTP ${res.status}.`);
  const cookie = mergeCookies("", res.headers.getSetCookie());
  const csrf = res.headers.get("x-csrf-token") || "";
  if (!cookie) throw new DataUpstreamError("Connexion du compte de service : aucune session reçue.");
  return { cookie, csrf };
}

async function getSession(fresh = false): Promise<Session> {
  if (session && !fresh) return session;
  if (!loggingIn) {
    loggingIn = login()
      .then((s) => (session = s))
      .finally(() => {
        loggingIn = null;
      });
  }
  return loggingIn;
}

async function refreshCsrf(s: Session): Promise<void> {
  const res = await fetch(`${baseUrl()}/rest/auth/me?lang=fr`, {
    headers: { Accept: "application/json", Cookie: s.cookie, "X-CSRF-Token": "Fetch" },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  s.cookie = mergeCookies(s.cookie, res.headers.getSetCookie());
  s.csrf = res.headers.get("x-csrf-token") || s.csrf;
}

/**
 * Appel au portail avec la session du compte de service : reconnexion une
 * fois sur 401, nouveau jeton CSRF une fois si FormSolution le réclame.
 */
async function call(method: string, pathAndQuery: string, body?: unknown): Promise<Response> {
  let s = await getSession();
  for (let attempt = 0; attempt < 3; attempt++) {
    const headers: Record<string, string> = { Accept: "application/json", Cookie: s.cookie };
    if (method !== "GET") headers["X-CSRF-Token"] = s.csrf;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(`${baseUrl()}${pathAndQuery}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new DataUpstreamError(timeout ? "FormSolution met trop de temps à répondre." : "FormSolution injoignable.", timeout ? 504 : 502);
    }
    s.cookie = mergeCookies(s.cookie, res.headers.getSetCookie());
    if ((res.headers.get("x-csrf-token") || "").toLowerCase() === "required" && attempt < 2) {
      await refreshCsrf(s);
      continue;
    }
    if (res.status === 401 && attempt < 2) {
      s = await getSession(true);
      continue;
    }
    return res;
  }
  throw new DataUpstreamError("FormSolution refuse la session du compte de service.");
}

async function expectOk(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  let detail = "";
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    /* corps illisible */
  }
  console.error(`[formsolution-data] ${what} : HTTP ${res.status} ${detail}`);
  throw new DataUpstreamError(`${what} : HTTP ${res.status}.`);
}

/* ───────── Lecture, structure, écriture ───────── */

/** Toute la table (refuse au-delà de `max` lignes plutôt que d'en perdre). */
export async function readTable(table: string, max = MAX_REWRITE_ROWS): Promise<Table> {
  const res = await call("GET", `/rest/execute/_/${tablePath(table)}?firstrow=1&maxrows=${max + 1}`);
  await expectOk(res, `Lecture de ${table}`);
  const data = (await res.json()) as { columns?: Column[]; results?: Value[][] };
  const columns = Array.isArray(data.columns) ? data.columns.map((c) => ({ name: c.name, type: c.type })) : [];
  const results = Array.isArray(data.results) ? data.results : [];
  if (!columns.length) throw new DataUpstreamError(`Lecture de ${table} : réponse sans colonnes.`);
  if (results.length > max) throw new DataUpstreamError(`${table} dépasse ${max} lignes : réécriture refusée.`);
  return {
    columns,
    rows: results.map((values) => Object.fromEntries(columns.map((c, i) => [c.name, values[i] ?? null]))),
  };
}

export async function tableFields(table: string): Promise<Field[]> {
  const res = await call("GET", `/rest/datacollection/_/${tablePath(table)}`);
  await expectOk(res, `Structure de ${table}`);
  const data = (await res.json()) as { fields?: Field[] };
  if (!Array.isArray(data.fields)) throw new DataUpstreamError(`Structure de ${table} : réponse inattendue.`);
  return data.fields.map((f) => ({
    name: f.name,
    type: f.type,
    size: f.size,
    primaryKey: !!f.primaryKey,
    nullable: f.nullable !== false,
  }));
}

async function clearTable(table: string): Promise<void> {
  await expectOk(await call("DELETE", `/rest/execute/_/${tablePath(table)}`), `Vidage de ${table}`);
}

async function insertRows(table: string, columns: Column[], rows: Row[]): Promise<void> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const results = rows.slice(i, i + INSERT_CHUNK).map((r) => columns.map((c) => r[c.name] ?? null));
    await expectOk(await call("POST", `/rest/execute/${tablePath(table)}`, { columns, results }), `Insertion dans ${table}`);
  }
}

/* ───────── Contrôles avant d'écrire ───────── */

export class InvalidRows extends Error {}

function checkValue(f: Field, v: Value): string | null {
  if (v === null || v === undefined || v === "") return f.nullable ? null : `${f.name} est obligatoire`;
  switch (f.type) {
    case "INTEGER":
      return Number.isInteger(v) ? null : `${f.name} : entier attendu (${String(v)})`;
    case "DOUBLE":
      return typeof v === "number" && Number.isFinite(v) ? null : `${f.name} : nombre attendu (${String(v)})`;
    case "BOOLEAN":
      return typeof v === "boolean" ? null : `${f.name} : vrai/faux attendu`;
    case "STRING":
      if (typeof v !== "string") return `${f.name} : texte attendu`;
      return f.size && v.length > f.size ? `${f.name} : ${f.size} caractères au plus` : null;
    default:
      return null;
  }
}

/** Types, tailles, obligatoires et doublons de clé : TOUT est vérifié avant de vider la table. */
export function validateRows(fields: Field[], rows: Row[]): void {
  const keys = fields.filter((f) => f.primaryKey).map((f) => f.name);
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    for (const f of fields) {
      const err = checkValue(f, row[f.name] ?? null);
      if (err) throw new InvalidRows(`ligne ${i + 1} : ${err}`);
    }
    if (keys.length) {
      const k = JSON.stringify(keys.map((name) => row[name]));
      if (seen.has(k)) throw new InvalidRows(`ligne ${i + 1} : clé ${k} en double`);
      seen.add(k);
    }
  });
}

function sameRows(columns: Column[], a: Row[], b: Row[]): boolean {
  const canon = (rows: Row[]) =>
    rows.map((r) => JSON.stringify(columns.map((c) => r[c.name] ?? null))).sort();
  const x = canon(a);
  const y = canon(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/* ───────── Sauvegardes ───────── */

export function backupDir(): string {
  const base = process.env.DATA_DIR || path.join(process.cwd(), "data");
  return path.resolve(/*turbopackIgnore: true*/ base, "sauvegardes");
}

function saveBackup(table: string, before: Table, meta: Record<string, unknown>): string {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}_${table}.json`);
  writeFileSync(file, JSON.stringify({ table, host: dataHost(), savedAt: new Date().toISOString(), ...meta, ...before }, null, 1));
  return file;
}

/* ───────── Réécriture complète ───────── */

export type RewriteResult = { table: string; before: Table; after: Row[]; backup: string };

export class RewriteError extends Error {
  constructor(
    message: string,
    /** false = la table n'a PAS pu être remise dans son état d'origine. */
    readonly restored: boolean,
    readonly backup: string,
  ) {
    super(message);
  }
}

/**
 * Réécrit `table` avec `transform(lignes actuelles)`. `transform` peut lever
 * une erreur (contrôle de concurrence…) : rien n'est alors écrit.
 */
export async function rewriteTable(
  table: string,
  transform: (rows: Row[]) => Row[],
  meta: Record<string, unknown> = {},
): Promise<RewriteResult> {
  const fields = await tableFields(table);
  const before = await readTable(table);
  const after = transform(before.rows.map((r) => ({ ...r })));
  if (after.length !== before.rows.length) {
    throw new InvalidRows(`${table} : ${before.rows.length} lignes avant, ${after.length} après — réécriture refusée.`);
  }
  validateRows(fields, after);
  const backup = saveBackup(table, before, meta);

  try {
    await clearTable(table);
    await insertRows(table, before.columns, after);
    const check = await readTable(table);
    if (!sameRows(before.columns, check.rows, after)) throw new Error(`${table} : contenu relu différent de celui écrit`);
    return { table, before, after, backup };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const restored = await restore(table, before);
    console.error(`[formsolution-data] réécriture de ${table} échouée (${reason}) ; restauration ${restored ? "OK" : "ÉCHOUÉE"} ; sauvegarde ${backup}`);
    throw new RewriteError(
      restored
        ? `Écriture dans ${table} impossible (${reason}). La table a été remise dans son état d'origine.`
        : `Écriture dans ${table} impossible (${reason}) et la restauration a échoué : sauvegarde ${path.basename(backup)}.`,
      restored,
      backup,
    );
  }
}

/** Remet `table` dans l'état `before` ; true si la relecture le confirme. */
export async function restore(table: string, before: Table): Promise<boolean> {
  try {
    await clearTable(table);
    await insertRows(table, before.columns, before.rows);
    const check = await readTable(table);
    return sameRows(before.columns, check.rows, before.rows);
  } catch (err) {
    console.error(`[formsolution-data] restauration de ${table} :`, err);
    return false;
  }
}

/** Hôte des tables (affiché à l'utilisateur, sans identifiants). */
export function dataHostName(): string {
  return dataHost();
}
