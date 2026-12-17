/**
 * Rapports enregistrés : forme d'une définition et validation côté serveur.
 *
 * Le serveur ne calcule rien : les données viennent de FormSolution, dans le
 * navigateur (legacy-src/js/report-builder.js). Il stocke seulement la
 * définition, après en avoir contrôlé la forme et la taille.
 */

export const REPORT_MODULES = [
  "commande",
  "voyage",
  "caisse",
  "carburation",
  "guerite",
  "facturation",
  "administration",
] as const;
export type ReportModule = (typeof REPORT_MODULES)[number];

export const AGGREGATIONS = ["count", "sum", "avg", "min", "max", "distinct"] as const;
export const GRANULARITIES = ["", "day", "week", "month", "year"] as const;
export const FILTER_OPS = ["eq", "neq", "contains", "ncontains", "gt", "gte", "lt", "lte", "empty", "nempty"] as const;

export type ReportDefinition = {
  dataset: string;
  mode: "group" | "detail";
  groupBy: { field: string; granularity?: (typeof GRANULARITIES)[number] }[];
  measures: { field?: string; agg: (typeof AGGREGATIONS)[number]; label?: string }[];
  filters: { field: string; op: (typeof FILTER_OPS)[number]; value?: string }[];
  columns: string[];
  sort?: { field: string; dir: "asc" | "desc" };
};

export type ReportInput = {
  name: string;
  module: ReportModule;
  description: string;
  definition: ReportDefinition;
};

const MAX_DEFINITION_BYTES = 64 * 1024;
const FIELD = /^[\p{L}\p{N}_.#:-]{1,200}$/u;
const DATASET = /^[a-z][a-z0-9_]{0,63}$/;

class InvalidReport extends Error {}

function str(v: unknown, max: number, what: string, allowEmpty = false): string {
  if (typeof v !== "string") throw new InvalidReport(`${what} : texte attendu`);
  const s = v.trim();
  if (!allowEmpty && !s) throw new InvalidReport(`${what} : obligatoire`);
  if (s.length > max) throw new InvalidReport(`${what} : ${max} caractères au plus`);
  return s;
}

function field(v: unknown, what: string): string {
  if (typeof v !== "string" || !FIELD.test(v)) throw new InvalidReport(`${what} : champ invalide`);
  return v;
}

function list<T>(v: unknown, max: number, what: string, each: (x: Record<string, unknown>, i: number) => T): T[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new InvalidReport(`${what} : liste attendue`);
  if (v.length > max) throw new InvalidReport(`${what} : ${max} éléments au plus`);
  return v.map((x, i) => {
    if (typeof x === "string") return each({ field: x }, i);
    if (!x || typeof x !== "object") throw new InvalidReport(`${what} : élément invalide`);
    return each(x as Record<string, unknown>, i);
  });
}

function oneOf<T extends readonly string[]>(v: unknown, values: T, what: string): T[number] {
  if (typeof v !== "string" || !(values as readonly string[]).includes(v)) throw new InvalidReport(`${what} : valeur inconnue`);
  return v as T[number];
}

export function parseDefinition(raw: unknown): ReportDefinition {
  if (!raw || typeof raw !== "object") throw new InvalidReport("définition manquante");
  const d = raw as Record<string, unknown>;
  if (typeof d.dataset !== "string" || !DATASET.test(d.dataset)) throw new InvalidReport("jeu de données invalide");
  const mode = oneOf(d.mode, ["group", "detail"] as const, "mode");
  const def: ReportDefinition = {
    dataset: d.dataset,
    mode,
    groupBy: list(d.groupBy, 3, "regroupement", (x) => {
      const granularity = x.granularity === undefined ? "" : oneOf(x.granularity, GRANULARITIES, "granularité");
      return granularity ? { field: field(x.field, "regroupement"), granularity } : { field: field(x.field, "regroupement") };
    }),
    measures: list(d.measures, 20, "mesures", (x) => {
      const agg = oneOf(x.agg, AGGREGATIONS, "agrégat");
      const m: ReportDefinition["measures"][number] = { agg };
      if (agg !== "count" || x.field !== undefined) m.field = field(x.field, "mesure");
      if (x.label !== undefined) m.label = str(x.label, 120, "libellé de mesure", true);
      return m;
    }),
    filters: list(d.filters, 20, "filtres", (x) => {
      const f: ReportDefinition["filters"][number] = { field: field(x.field, "filtre"), op: oneOf(x.op, FILTER_OPS, "opérateur") };
      if (x.value !== undefined) f.value = str(String(x.value), 500, "valeur de filtre", true);
      return f;
    }),
    columns: list(d.columns, 100, "colonnes", (x) => field(x.field, "colonne")),
  };
  if (d.sort !== undefined && d.sort !== null) {
    const s = d.sort as Record<string, unknown>;
    def.sort = { field: field(s.field, "tri"), dir: oneOf(s.dir, ["asc", "desc"] as const, "sens du tri") };
  }
  if (mode === "group" && !def.groupBy.length && !def.measures.length) {
    throw new InvalidReport("un rapport regroupé demande au moins un regroupement ou une mesure");
  }
  if (mode === "detail" && !def.columns.length) throw new InvalidReport("un rapport détaillé demande au moins une colonne");
  return def;
}

/** Corps de POST / PUT → rapport validé, ou message d'erreur lisible. */
export function parseReportInput(body: unknown): { ok: true; value: ReportInput } | { ok: false; error: string } {
  try {
    if (!body || typeof body !== "object") throw new InvalidReport("corps JSON attendu");
    const b = body as Record<string, unknown>;
    if (JSON.stringify(b.definition ?? null).length > MAX_DEFINITION_BYTES) throw new InvalidReport("définition trop volumineuse");
    return {
      ok: true,
      value: {
        name: str(b.name, 120, "nom"),
        module: oneOf(b.module, REPORT_MODULES, "module"),
        description: b.description === undefined ? "" : str(b.description, 500, "description", true),
        definition: parseDefinition(b.definition),
      },
    };
  } catch (err) {
    if (err instanceof InvalidReport) return { ok: false, error: err.message };
    throw err;
  }
}

export type ReportRow = {
  id: number;
  name: string;
  module: string;
  description: string;
  definition: string;
  is_template: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
};

export function toApi(r: ReportRow) {
  return {
    id: r.id,
    name: r.name,
    module: r.module,
    description: r.description,
    definition: JSON.parse(r.definition) as ReportDefinition,
    isTemplate: r.is_template === 1,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
