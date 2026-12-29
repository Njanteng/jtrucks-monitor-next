/**
 * Rapports enregistrés, stockés dans la table FormSolution `jtrucks_reports`
 * (base `data`, schéma `public`) avec la session de l'utilisateur :
 *
 *   id INTEGER (clé) · name STRING(120) · module STRING(50)
 *   description STRING(500), peut être vide · definition STRING (JSON)
 *   is_template BOOLEAN · created_by STRING(100) · created_at DATETIME
 *   updated_by STRING(100), peut être vide · updated_at DATETIME, peut être vide
 *
 * FormSolution ne numérote pas les lignes : id = plus grand id + 1. Il ne
 * sait pas non plus modifier ou supprimer UNE ligne : chaque écriture
 * réécrit toute la table (lib/formsolution-data.ts : sauvegarde, contrôle,
 * restauration). Les écritures d'un même serveur passent l'une après
 * l'autre (file d'attente ci-dessous). Deux serveurs qui écriraient en même
 * temps pourraient perdre une modification : le Monitor n'en a qu'un.
 *
 * Les modèles fournis (lib/report-templates.ts) sont écrits dans la table,
 * is_template = vrai, la première fois qu'un compte autorisé à écrire ouvre
 * la liste. Tant que ce n'est pas fait, la liste les montre quand même, avec
 * un id négatif (ils ne se modifient pas).
 */
import { json } from "./http";
import {
  DataForbidden,
  DataUpstreamError,
  InvalidRows,
  RewriteError,
  readTable,
  rewriteTable,
  isoOfDateTime,
  utcDateTime,
  type DataSession,
  type Row,
} from "./formsolution-data";
import { REPORT_TEMPLATES } from "./report-templates";
import type { ReportDefinition, ReportInput } from "./reports";

export const REPORTS_TABLE = "jtrucks_reports";

export type ApiReport = {
  id: number;
  name: string;
  module: string;
  description: string;
  definition: ReportDefinition;
  isTemplate: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export class ReportNotFound extends Error {}
export class TemplateReadOnly extends Error {}
/** Levée dans un transform pour ne rien écrire (les modèles sont déjà là). */
class NothingToDo extends Error {}

/* ───────── File d'attente des écritures ───────── */

let queue: Promise<unknown> = Promise.resolve();

function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/* ───────── Conversion ───────── */

function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

/** Ligne de la table → rapport de l'API, ou null si la définition est illisible. */
function toApi(row: Row): ApiReport | null {
  let definition: ReportDefinition;
  try {
    definition = JSON.parse(str(row.definition)) as ReportDefinition;
  } catch {
    console.warn(`[reports] rapport ${String(row.id)} ignoré : définition JSON illisible`);
    return null;
  }
  if (!definition || typeof definition !== "object") return null;
  const createdAt = isoOfDateTime(row.created_at);
  return {
    id: Number(row.id),
    name: str(row.name),
    module: str(row.module),
    description: str(row.description),
    definition,
    isTemplate: row.is_template === true,
    createdBy: str(row.created_by),
    updatedBy: str(row.updated_by) || str(row.created_by),
    createdAt,
    updatedAt: isoOfDateTime(row.updated_at) ?? createdAt,
  };
}

function sortReports(list: ApiReport[]): ApiReport[] {
  return list.sort(
    (a, b) =>
      Number(b.isTemplate) - Number(a.isTemplate) ||
      a.module.localeCompare(b.module) ||
      a.name.localeCompare(b.name, "fr", { sensitivity: "base" }),
  );
}

function nextId(rows: Row[]): number {
  return rows.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
}

function templateRows(start: number, now: string): Row[] {
  return REPORT_TEMPLATES.map((t, i) => ({
    id: start + i,
    name: t.name,
    module: t.module,
    description: t.description || null,
    definition: JSON.stringify(t.definition),
    is_template: true,
    created_by: "modèle",
    created_at: now,
    updated_by: null,
    updated_at: null,
  }));
}

/** Modèles fournis, non encore écrits dans la table (ids négatifs, lecture seule). */
function virtualTemplates(): ApiReport[] {
  return REPORT_TEMPLATES.map((t, i) => ({
    id: -(i + 1),
    name: t.name,
    module: t.module,
    description: t.description || "",
    definition: t.definition as ReportDefinition,
    isTemplate: true,
    createdBy: "modèle",
    updatedBy: "modèle",
    createdAt: null,
    updatedAt: null,
  }));
}

/* ───────── Lecture ───────── */

/**
 * Tous les rapports. Si la table n'a pas encore les modèles fournis et que
 * le compte peut écrire, ils y sont ajoutés ; sinon ils sont montrés sans
 * être enregistrés.
 */
export async function listReports(s: DataSession, canWrite: boolean): Promise<ApiReport[]> {
  let rows = (await readTable(s, REPORTS_TABLE)).rows;
  const hasTemplates = rows.some((r) => r.is_template === true);
  if (!hasTemplates && REPORT_TEMPLATES.length) {
    if (canWrite) {
      try {
        rows = await seedTemplates(s);
      } catch (err) {
        if (!(err instanceof DataForbidden)) console.error("[reports] modèles fournis non enregistrés :", err);
      }
    }
    if (!rows.some((r) => r.is_template === true)) {
      return sortReports([...virtualTemplates(), ...rows.map(toApi).filter((r): r is ApiReport => r !== null)]);
    }
  }
  return sortReports(rows.map(toApi).filter((r): r is ApiReport => r !== null));
}

function seedTemplates(s: DataSession): Promise<Row[]> {
  return exclusive(async () => {
    try {
      const result = await rewriteTable(
        s,
        REPORTS_TABLE,
        (rows) => {
          if (rows.some((r) => r.is_template === true)) throw new NothingToDo();
          return [...rows, ...templateRows(nextId(rows), utcDateTime())];
        },
        { operation: "modèles fournis" },
        { rowDelta: REPORT_TEMPLATES.length },
      );
      return result.after;
    } catch (err) {
      if (err instanceof NothingToDo) return (await readTable(s, REPORTS_TABLE)).rows;
      throw err;
    }
  });
}

/* ───────── Écritures ───────── */

function fieldsOf(input: ReportInput): Row {
  return {
    name: input.name,
    module: input.module,
    description: input.description || null,
    definition: JSON.stringify(input.definition),
  };
}

export function createReport(s: DataSession, input: ReportInput, login: string): Promise<ApiReport> {
  return exclusive(async () => {
    let created: Row | null = null;
    await rewriteTable(
      s,
      REPORTS_TABLE,
      (rows) => {
        created = {
          id: nextId(rows),
          ...fieldsOf(input),
          is_template: false,
          created_by: login,
          created_at: utcDateTime(),
          updated_by: null,
          updated_at: null,
        };
        return [...rows, created];
      },
      { operation: "création", by: login, name: input.name },
      { rowDelta: 1 },
    );
    return toApi(created!)!;
  });
}

/** Ligne modifiable `id`, ou erreur (introuvable, modèle fourni). */
function editableRow(rows: Row[], id: number): Row {
  const row = rows.find((r) => Number(r.id) === id);
  if (!row) throw new ReportNotFound();
  if (row.is_template === true) throw new TemplateReadOnly();
  return row;
}

export function updateReport(s: DataSession, id: number, input: ReportInput, login: string): Promise<ApiReport> {
  return exclusive(async () => {
    let updated: Row | null = null;
    await rewriteTable(
      s,
      REPORTS_TABLE,
      (rows) => {
        editableRow(rows, id);
        return rows.map((r) => {
          if (Number(r.id) !== id) return r;
          updated = { ...r, ...fieldsOf(input), updated_by: login, updated_at: utcDateTime() };
          return updated;
        });
      },
      { operation: "modification", by: login, id },
    );
    return toApi(updated!)!;
  });
}

export function deleteReport(s: DataSession, id: number, login: string): Promise<void> {
  return exclusive(async () => {
    await rewriteTable(
      s,
      REPORTS_TABLE,
      (rows) => {
        editableRow(rows, id);
        return rows.filter((r) => Number(r.id) !== id);
      },
      { operation: "suppression", by: login, id },
      { rowDelta: -1 },
    );
  });
}

export async function getReport(s: DataSession, id: number): Promise<ApiReport | null> {
  const row = (await readTable(s, REPORTS_TABLE)).rows.find((r) => Number(r.id) === id);
  return row ? toApi(row) : null;
}

/* ───────── Erreurs → réponses HTTP ───────── */

/** Réponse des routes /api/reports pour une erreur du stockage. */
export function reportFailure(err: unknown): Response {
  if (err instanceof ReportNotFound) return json({ error: "not_found" }, 404);
  if (err instanceof TemplateReadOnly) {
    return json({ error: "forbidden", message: "Un modèle fourni ne se modifie pas : enregistrez une copie." }, 403);
  }
  if (err instanceof InvalidRows) {
    const size = err.message.match(/definition : (\d+) caractères au plus/);
    const message = size
      ? `Rapport trop volumineux : sa définition dépasse ${size[1]} caractères (colonne definition de ${REPORTS_TABLE}). Retirez des colonnes ou des filtres.`
      : `Rapport refusé : ${err.message}`;
    return json({ error: "bad_request", message }, 400);
  }
  if (err instanceof RewriteError) return json({ error: "write_failed", message: err.message, restored: err.restored }, 502);
  if (err instanceof DataUpstreamError) return json({ error: "upstream", message: err.message }, err.status);
  console.error("[reports]", err);
  return json({ error: "server_error", message: err instanceof Error ? err.message : "Erreur inattendue." }, 500);
}
