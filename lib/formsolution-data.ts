/**
 * Accès aux TABLES de données FormSolution (base `data`, schéma `public`),
 * côté serveur, avec la session FormSolution de l'utilisateur connecté.
 *
 * Aucun identifiant n'est configuré sur le serveur : c'est FormSolution qui
 * décide. Pour écrire, le compte de l'utilisateur doit avoir le droit
 * STUDIO_DATASOURCE_EDIT ; sinon FormSolution répond 403 avant tout
 * changement (le vidage est la première écriture).
 *
 * Endpoints du portail (docs : passation « accès aux données FormSolution ») :
 *   lecture    GET    /portal/rest/execute/_/data/public/<table>?firstrow=1&maxrows=N
 *   structure  GET    /portal/rest/datacollection/_/data/public/<table>
 *   vidage     DELETE /portal/rest/execute/_/data/public/<table>   (sans corps)
 *   suppression ciblée
 *              DELETE /portal/rest/execute/_/data/public/<table>   corps {colonne: valeur, …}
 *   insertion  POST   /portal/rest/execute/data/public/<table>   (sans « _/ »)
 *
 * La suppression ciblée (non documentée, signalée par l'éditeur et vérifiée
 * sur citizen et gm le 29/12/2026) efface les lignes dont TOUTES les colonnes
 * données ont ces valeurs. Sans corps ou avec {} elle vide la table :
 * deleteWhere() refuse donc un filtre vide ou contenant null. Il n'existe pas
 * de mise à jour : updateRows() supprime chaque ligne par sa clé puis insère
 * sa nouvelle version, et remet l'ancienne si quelque chose échoue. Seules
 * les lignes visées sont touchées : le reste de la table ne disparaît jamais,
 * même un instant.
 *
 * rewriteTable() (petites tables) lit toute la table, calcule la nouvelle
 * version, sauvegarde l'ancienne sur disque, vide la table, réinsère, relit
 * pour vérifier, et restaure la sauvegarde si quelque chose échoue.
 *
 * Dates (DATETIME) : FormSolution n'accepte en écriture que
 * « AAAA-MM-JJ HH:mm:ss » (avec un « T », l'heure est perdue) et relit
 * « AAAA-MM-JJTHH:mm[:ss] », sans fuseau. Tout est ramené à la forme
 * d'écriture dès la lecture (dateTimeOf), ce qui garde les comparaisons et
 * les réinsertions justes. Les heures stockées par le Monitor sont en UTC.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TARGET_HOST, UPSTREAM_TIMEOUT_MS, upstreamUrl } from "./formsolution";

export type ColumnType = "STRING" | "INTEGER" | "DOUBLE" | "BOOLEAN" | "DATE" | "DATETIME" | "TIME" | "OTHER" | string;
export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;
export type Column = { name: string; type: ColumnType };
export type Field = Column & { size?: number; primaryKey: boolean; nullable: boolean };
export type Table = { columns: Column[]; rows: Row[] };

/** Plus grande table que rewriteTable() accepte de réécrire. */
const MAX_REWRITE_ROWS = 500;
const INSERT_CHUNK = 50;
/** gm refuse les pages de plus de 1000 lignes environ. */
const PAGE_ROWS = 1000;
const MAX_PAGES = 50;

export class DataUpstreamError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}
/** Session FormSolution expirée (401) : l'utilisateur doit se reconnecter. */
export class DataSessionExpired extends DataUpstreamError {
  constructor() {
    super("Session FormSolution expirée : reconnectez-vous.", 401);
  }
}
/** FormSolution refuse l'opération à ce compte (403). */
export class DataForbidden extends DataUpstreamError {
  constructor(
    readonly what: string,
    suffix = "",
  ) {
    super(
      `Votre compte FormSolution n'a pas le droit nécessaire (${what}) : il faut STUDIO_DATASOURCE_EDIT sur ${TARGET_HOST}.${suffix}`,
      403,
    );
  }
}

/** Nom de table accepté (évite toute injection dans le chemin). */
function tablePath(table: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(table)) throw new Error(`Nom de table invalide : ${table}`);
  return `data/public/${table}`;
}

/* ───────── Session de l'utilisateur ───────── */

/** Cookie de la requête de l'utilisateur et jeton CSRF FormSolution (écritures). */
export type DataSession = { cookie: string; csrf: string };

/** « a=1; b=2 » + Set-Cookie reçus → jar mis à jour. */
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

export function sessionOf(cookie: string): DataSession {
  return { cookie, csrf: "" };
}

/** Jeton CSRF FormSolution pour cette session (obligatoire hors GET). */
async function fetchCsrf(s: DataSession): Promise<void> {
  let res: Response;
  try {
    res = await fetch(upstreamUrl("/rest/auth/me", "?lang=fr"), {
      headers: { Accept: "application/json", Cookie: s.cookie, "X-CSRF-Token": "Fetch" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    throw new DataUpstreamError("FormSolution injoignable.");
  }
  if (res.status === 401) throw new DataSessionExpired();
  s.cookie = mergeCookies(s.cookie, res.headers.getSetCookie());
  s.csrf = res.headers.get("x-csrf-token") || "";
}

/**
 * Appel au portail avec la session de l'utilisateur ; nouveau jeton CSRF une
 * fois si FormSolution le réclame. 401 → DataSessionExpired.
 */
async function call(s: DataSession, method: string, pathAndQuery: string, body?: unknown, accept = "application/json"): Promise<Response> {
  if (method !== "GET" && !s.csrf) await fetchCsrf(s);
  for (let attempt = 0; ; attempt++) {
    const headers: Record<string, string> = { Accept: accept, Cookie: s.cookie };
    if (method !== "GET") headers["X-CSRF-Token"] = s.csrf;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(upstreamUrl(pathAndQuery), {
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
    if ((res.headers.get("x-csrf-token") || "").toLowerCase() === "required" && attempt === 0) {
      await fetchCsrf(s);
      continue;
    }
    if (res.status === 401) throw new DataSessionExpired();
    return res;
  }
}

/** Appel au portail hors tables (dossiers, tâches) : même session, même CSRF, mêmes erreurs. */
export function portalCall(s: DataSession, method: string, pathAndQuery: string, opts: { body?: unknown; accept?: string } = {}): Promise<Response> {
  return call(s, method, pathAndQuery, opts.body, opts.accept);
}

export async function expectOk(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  if (res.status === 403) throw new DataForbidden(what.charAt(0).toLowerCase() + what.slice(1));
  let detail = "";
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    /* corps illisible */
  }
  console.error(`[formsolution-data] ${what} : HTTP ${res.status} ${detail}`);
  throw new DataUpstreamError(`${what} : HTTP ${res.status}.`);
}

/* ───────── Dates ───────── */

const DATETIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?$/;

/** Valeur DATETIME lue ou à écrire → « AAAA-MM-JJ HH:mm:ss », ou null si illisible. */
export function dateTimeOf(v: Value): string | null {
  if (typeof v !== "string") return null;
  const m = v.trim().match(DATETIME);
  return m ? `${m[1]} ${m[2]}:${m[3] ?? "00"}` : null;
}

/** Instant → DATETIME FormSolution, en UTC. */
export function utcDateTime(d = new Date()): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

/** DATETIME FormSolution (UTC) → ISO 8601, ou null. */
export function isoOfDateTime(v: Value): string | null {
  const dt = dateTimeOf(v);
  return dt ? `${dt.replace(" ", "T")}Z` : null;
}

function normalize(columns: Column[], row: Row): Row {
  for (const c of columns) {
    if (c.type === "DATETIME" && row[c.name] !== null) row[c.name] = dateTimeOf(row[c.name]) ?? row[c.name];
  }
  return row;
}

/* ───────── Lecture, structure, écriture ───────── */

/** Toute la table (refuse au-delà de `max` lignes plutôt que d'en perdre). */
export async function readTable(s: DataSession, table: string, max = MAX_REWRITE_ROWS): Promise<Table> {
  const res = await call(s, "GET", `/rest/execute/_/${tablePath(table)}?firstrow=1&maxrows=${max + 1}`);
  await expectOk(res, `Lecture de ${table}`);
  const data = (await res.json()) as { columns?: Column[]; results?: Value[][] };
  const columns = Array.isArray(data.columns) ? data.columns.map((c) => ({ name: c.name, type: c.type })) : [];
  const results = Array.isArray(data.results) ? data.results : [];
  if (!columns.length) throw new DataUpstreamError(`Lecture de ${table} : réponse sans colonnes.`);
  if (results.length > max) throw new DataUpstreamError(`${table} dépasse ${max} lignes : réécriture refusée.`);
  return {
    columns,
    rows: results.map((values) => normalize(columns, Object.fromEntries(columns.map((c, i) => [c.name, values[i] ?? null])))),
  };
}

/**
 * Toute la table, lue par pages de 1000 lignes (tables qui peuvent être
 * grandes, comme jtrucks_facture). Refuse au-delà de 50 pages.
 */
export async function readAllRows(s: DataSession, table: string): Promise<Table> {
  let columns: Column[] = [];
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const first = page * PAGE_ROWS + 1;
    const res = await call(s, "GET", `/rest/execute/_/${tablePath(table)}?firstrow=${first}&maxrows=${PAGE_ROWS}`);
    await expectOk(res, `Lecture de ${table}`);
    const data = (await res.json()) as { columns?: Column[]; results?: Value[][] };
    if (!columns.length) columns = Array.isArray(data.columns) ? data.columns.map((c) => ({ name: c.name, type: c.type })) : [];
    if (!columns.length) throw new DataUpstreamError(`Lecture de ${table} : réponse sans colonnes.`);
    const results = Array.isArray(data.results) ? data.results : [];
    for (const values of results) rows.push(normalize(columns, Object.fromEntries(columns.map((c, i) => [c.name, values[i] ?? null]))));
    if (results.length < PAGE_ROWS) return { columns, rows };
  }
  throw new DataUpstreamError(`${table} dépasse ${MAX_PAGES * PAGE_ROWS} lignes : lecture interrompue.`);
}

/** Lignes d'une requête nommée du Studio (workspace `default`). null si elle n'existe pas. */
export async function runQuery(s: DataSession, name: string, params: Record<string, string>, max = 50): Promise<Row[] | null> {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(name)) throw new Error(`Nom de requête invalide : ${name}`);
  const q = new URLSearchParams({ ...params, firstrow: "1", maxrows: String(max) });
  const res = await call(s, "GET", `/rest/execute/default/${name}?${q}`);
  if (res.status === 404 || res.status === 400) return null;
  await expectOk(res, `Requête ${name}`);
  const data = (await res.json()) as { columns?: Column[]; results?: Value[][] };
  const columns = Array.isArray(data.columns) ? data.columns : [];
  return (Array.isArray(data.results) ? data.results : []).map((v) => Object.fromEntries(columns.map((c, i) => [c.name, v[i] ?? null])));
}

/**
 * Premier des noms qui désigne une table existante sur ce serveur. gm a
 * renommé ses tables avec le préfixe jtrucks_ (constaté le 30/12/2026) ;
 * citizen peut garder les anciens noms. Résultat gardé par serveur.
 */
const resolvedTables = new Map<string, string>();
export async function resolveTable(s: DataSession, names: string[]): Promise<string> {
  const key = `${TARGET_HOST}|${names.join(",")}`;
  const hit = resolvedTables.get(key);
  if (hit) return hit;
  for (const name of names) {
    try {
      await tableFields(s, name);
    } catch (err) {
      if (err instanceof DataSessionExpired || err instanceof DataForbidden) throw err;
      continue; // table absente (HTTP 400) : nom suivant
    }
    resolvedTables.set(key, name);
    return name;
  }
  throw new DataUpstreamError(`Aucune des tables ${names.join(" / ")} n'existe sur ${TARGET_HOST}.`, 502);
}

export async function tableFields(s: DataSession, table: string): Promise<Field[]> {
  const res = await call(s, "GET", `/rest/datacollection/_/${tablePath(table)}`);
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

async function clearTable(s: DataSession, table: string): Promise<void> {
  await expectOk(await call(s, "DELETE", `/rest/execute/_/${tablePath(table)}`), `Vidage de ${table}`);
}

/**
 * Supprime les lignes dont toutes les colonnes de `filter` ont ces valeurs.
 * Un filtre vide viderait la table : refusé, comme une valeur null.
 */
export async function deleteWhere(s: DataSession, table: string, filter: Row): Promise<void> {
  const entries = Object.entries(filter);
  if (!entries.length) throw new Error(`Suppression dans ${table} sans filtre refusée.`);
  for (const [k, v] of entries) {
    if (v === null || v === undefined || v === "") throw new Error(`Suppression dans ${table} : valeur vide pour ${k}, refusée.`);
  }
  await expectOk(await call(s, "DELETE", `/rest/execute/_/${tablePath(table)}`, filter), `Suppression dans ${table}`);
}

export async function insertRows(s: DataSession, table: string, columns: Column[], rows: Row[]): Promise<void> {
  // Noms de colonnes SEULS : gm répond HTTP 500 quand les colonnes de
  // l'insertion portent aussi leur type (constaté le 29/12/2026).
  const names = columns.map((c) => ({ name: c.name }));
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const results = rows.slice(i, i + INSERT_CHUNK).map((r) => {
      const row = normalize(columns, { ...r });
      return columns.map((c) => row[c.name] ?? null);
    });
    await expectOk(await call(s, "POST", `/rest/execute/${tablePath(table)}`, { columns: names, results }), `Insertion dans ${table}`);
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
    case "DATETIME":
      return dateTimeOf(v) ? null : `${f.name} : date et heure « AAAA-MM-JJ HH:mm:ss » attendues (${String(v)})`;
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
    rows.map((r) => JSON.stringify(columns.map((c) => normalize(columns, { ...r })[c.name] ?? null))).sort();
  const x = canon(a);
  const y = canon(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/* ───────── Sauvegardes ───────── */

let resolvedBackupDir: string | null = null;

/**
 * Dossier des sauvegardes : ${DATA_DIR}/sauvegardes, sinon ./data/sauvegardes.
 * Si ce dossier ne peut pas être créé (disque en lecture seule, comme sur
 * Vercel où seul /tmp s'écrit), repli sur le dossier temporaire du système.
 */
export function backupDir(): string {
  if (resolvedBackupDir) return resolvedBackupDir;
  const fallback = path.join(tmpdir(), "jtrucks-data", "sauvegardes");
  const base = process.env.DATA_DIR || (process.env.VERCEL ? path.dirname(fallback) : path.join(process.cwd(), "data"));
  const wanted = path.resolve(/*turbopackIgnore: true*/ base, "sauvegardes");
  try {
    mkdirSync(wanted, { recursive: true });
    resolvedBackupDir = wanted;
  } catch (err) {
    console.warn(`[formsolution-data] sauvegardes impossibles dans ${wanted} (${(err as Error).message}) : repli sur ${fallback}`);
    mkdirSync(fallback, { recursive: true });
    resolvedBackupDir = fallback;
  }
  return resolvedBackupDir;
}

function saveBackup(table: string, before: Table, meta: Record<string, unknown>): string {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}_${table}.json`);
  writeFileSync(file, JSON.stringify({ table, host: TARGET_HOST, savedAt: new Date().toISOString(), ...meta, ...before }, null, 1));
  return file;
}

/* ───────── Mise à jour de lignes précises ───────── */

export type UpdateResult = { table: string; before: Row[]; after: Row[]; backup: string };

/** Clé d'une ligne (colonnes de la clé primaire) → texte comparable. */
function keyOf(keys: string[], row: Row): string {
  return JSON.stringify(keys.map((k) => row[k] ?? null));
}

/**
 * Remplace des lignes existantes (repérées par la clé primaire de la table)
 * par leur nouvelle version : suppression ciblée puis insertion, ligne par
 * ligne pour la suppression, par paquets pour l'insertion. `before` =
 * version actuelle de ces lignes (lue juste avant, sert à la restauration et
 * à la sauvegarde sur disque). Relit ensuite les lignes pour vérifier ; en
 * cas d'échec, remet les anciennes versions et lève RewriteError.
 */
export async function updateRows(
  s: DataSession,
  table: string,
  fields: Field[],
  before: Row[],
  after: Row[],
  meta: Record<string, unknown> = {},
  /** Colonnes qui identifient une ligne, si la table n'a pas de clé primaire déclarée. */
  keyColumns?: string[],
): Promise<UpdateResult> {
  const keys = keyColumns?.length ? keyColumns : fields.filter((f) => f.primaryKey).map((f) => f.name);
  if (!keys.length) throw new InvalidRows(`${table} n'a pas de clé primaire : mise à jour impossible.`);
  if (before.length !== after.length) throw new InvalidRows(`${table} : ${before.length} lignes à remplacer, ${after.length} fournies.`);
  const beforeKeys = before.map((r) => keyOf(keys, r));
  after.forEach((r, i) => {
    if (keyOf(keys, r) !== beforeKeys[i]) throw new InvalidRows(`${table} : la clé de la ligne ${i + 1} a changé.`);
    // Seules les valeurs modifiées sont contrôlées : une ancienne ligne déjà
    // hors des règles de la table (vide obligatoire…) ne bloque pas l'écriture.
    for (const f of fields) {
      const v = r[f.name] ?? null;
      if (v === (before[i][f.name] ?? null)) continue;
      const err = checkValue(f, v);
      if (err) throw new InvalidRows(`${table}, ligne ${beforeKeys[i]} : ${err}`);
    }
  });
  const columns: Column[] = fields.map((f) => ({ name: f.name, type: f.type }));
  const backup = saveBackup(table, { columns, rows: before }, { ...meta, partial: true });
  if (!before.length) return { table, before, after, backup };

  const filterOf = (r: Row) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null]));
  let deleted = 0;
  try {
    for (const r of before) {
      await deleteWhere(s, table, filterOf(r));
      deleted++;
    }
    await insertRows(s, table, columns, after);
    const check = await readAllRows(s, table);
    const wanted = new Set(beforeKeys);
    const found = check.rows.filter((r) => wanted.has(keyOf(keys, r)));
    if (!sameRows(columns, found, after)) throw new Error(`${table} : lignes relues différentes de celles écrites`);
    return { table, before, after, backup };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (err instanceof DataForbidden && deleted === 0) throw new DataForbidden(err.what, " Aucune donnée n'a été modifiée.");
    const restored = await restoreRows(s, table, fields, before, keys);
    console.error(`[formsolution-data] mise à jour de ${table} échouée (${reason}) ; restauration ${restored ? "OK" : "ÉCHOUÉE"} ; sauvegarde ${backup}`);
    throw new RewriteError(
      restored
        ? `Écriture dans ${table} impossible (${reason}). Les lignes ont été remises dans leur état d'origine.`
        : `Écriture dans ${table} impossible (${reason}) et la restauration a échoué : sauvegarde ${path.basename(backup)}.`,
      restored,
      backup,
    );
  }
}

/** Remet ces lignes dans leur version `rows` (supprime ce qui porte leur clé, puis réinsère). */
export async function restoreRows(s: DataSession, table: string, fields: Field[], rows: Row[], keyColumns?: string[]): Promise<boolean> {
  const keys = keyColumns?.length ? keyColumns : fields.filter((f) => f.primaryKey).map((f) => f.name);
  if (!keys.length) return false;
  const columns: Column[] = fields.map((f) => ({ name: f.name, type: f.type }));
  try {
    for (const r of rows) await deleteWhere(s, table, Object.fromEntries(keys.map((k) => [k, r[k] ?? null])));
    await insertRows(s, table, columns, rows);
    const check = await readAllRows(s, table);
    const wanted = new Set(rows.map((r) => keyOf(keys, r)));
    return sameRows(columns, check.rows.filter((r) => wanted.has(keyOf(keys, r))), rows);
  } catch (err) {
    console.error(`[formsolution-data] restauration de lignes de ${table} :`, err);
    return false;
  }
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
 * `rowDelta` : nombre de lignes ajoutées (> 0) ou retirées (< 0) attendu ;
 * tout autre écart est refusé (garde-fou contre une table tronquée).
 */
export async function rewriteTable(
  s: DataSession,
  table: string,
  transform: (rows: Row[]) => Row[],
  meta: Record<string, unknown> = {},
  { rowDelta = 0 }: { rowDelta?: number } = {},
): Promise<RewriteResult> {
  const fields = await tableFields(s, table);
  const before = await readTable(s, table);
  const after = transform(before.rows.map((r) => ({ ...r })));
  if (after.length !== before.rows.length + rowDelta) {
    throw new InvalidRows(`${table} : ${before.rows.length} lignes avant, ${after.length} après — réécriture refusée.`);
  }
  validateRows(fields, after);
  const backup = saveBackup(table, before, meta);

  let cleared = false;
  try {
    await clearTable(s, table);
    cleared = true;
    await insertRows(s, table, before.columns, after);
    const check = await readTable(s, table);
    if (!sameRows(before.columns, check.rows, after)) throw new Error(`${table} : contenu relu différent de celui écrit`);
    return { table, before, after, backup };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // Refus de FormSolution au vidage : rien n'a changé, pas de restauration.
    if (err instanceof DataForbidden && !cleared) throw new DataForbidden(err.what, " Aucune donnée n'a été modifiée.");
    const restored = await restore(s, table, before);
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
export async function restore(s: DataSession, table: string, before: Table): Promise<boolean> {
  try {
    await clearTable(s, table);
    await insertRows(s, table, before.columns, before.rows);
    const check = await readTable(s, table);
    return sameRows(before.columns, check.rows, before.rows);
  } catch (err) {
    console.error(`[formsolution-data] restauration de ${table} :`, err);
    return false;
  }
}
