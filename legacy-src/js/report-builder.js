/**
 * ══════════════════════════════════════════════════════════════════
 * Générateur de rapports (onglet Rapports)
 * ══════════════════════════════════════════════════════════════════
 * Rapport = DÉFINITION (enregistrée dans la table FormSolution jtrucks_reports,
 * via /api/reports) appliquée aux données de la période chargées depuis
 * FormSolution. Rien n'est figé : jeu de données, regroupements, mesures,
 * filtres et colonnes sont choisis par l'utilisateur.
 *
 * Définition (validée côté serveur par lib/reports.ts) :
 *   { dataset, mode: "group" | "detail",
 *     groupBy:  [{ field, granularity: "" | day | week | month | year }],
 *     measures: [{ agg: count | sum | avg | min | max | distinct, field?, label? }],
 *     filters:  [{ field, op, value }],
 *     columns:  [field]            (mode détail)
 *     sort:     { field, dir } }   (champ, ou id de mesure "sum:litres", "count")
 *
 * Jeux de données : un par module (lignes de Store.data, champs déduits des
 * lignes elles-mêmes — un champ ajouté dans FormSolution apparaît tout seul)
 * + jeux dérivés de la carburation (carburation-rapport.js).
 */

const REPORT_AGGS = {
  count: "Nombre",
  sum: "Somme",
  avg: "Moyenne",
  min: "Minimum",
  max: "Maximum",
  distinct: "Nb distincts"
};
const REPORT_GRANULARITIES = { "": "Valeur exacte", day: "Jour", week: "Semaine", month: "Mois", year: "Année" };
const REPORT_FILTER_OPS = {
  eq: "est égal à",
  neq: "est différent de",
  contains: "contient",
  ncontains: "ne contient pas",
  gt: "est supérieur à",
  gte: "est supérieur ou égal à",
  lt: "est inférieur à",
  lte: "est inférieur ou égal à",
  empty: "est vide",
  nempty: "n'est pas vide"
};
const REPORT_MODULE_LABELS = {
  commande: "Commande",
  voyage: "Voyage",
  caisse: "Caisse",
  carburation: "Carburation",
  guerite: "Guérite",
  facturation: "Facturation",
  administration: "Administration"
};

const reportEsc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ───────── Jeux de données ───────── */

/** Champs d'un jeu dérivé : colonnes déjà décrites dans carburation-rapport.js. */
function reportFieldsFromColumns(columns, extra = []) {
  return [
    ...columns.map((c) => ({
      key: c.key,
      label: c.label,
      type: c.type === "litres" || c.type === "number" ? "number" : /^date/.test(c.key) || /date/i.test(c.label) ? "date" : "text"
    })),
    ...extra
  ];
}

/** Rapport de consommation de la période, calculé une fois par rendu. */
let reportConsoCache = null;
function reportConso() {
  if (!reportConsoCache) reportConsoCache = buildRapportConsommation();
  return reportConsoCache;
}

/** Module principal : lignes de Store.data et clé de libellés de tables.js. */
function reportModuleDataset(module, label, getRows, moduleKey) {
  return { module, label, moduleKey, getRows, fields: null };
}

const REPORT_DATASETS = {
  commande: reportModuleDataset("commande", "Commandes", () => filterValidRows(Store.data.commandes || [], "commandes"), "commande_principale"),
  voyage: reportModuleDataset("voyage", "Voyages", () => filterValidRows(getAllVoyages(), "voyages_periode"), "voyage_principale"),
  caisse: reportModuleDataset("caisse", "Opérations de caisse", () => filterValidRows(Store.data.caisse || [], "caisse"), "caisse_principale"),
  carburation: reportModuleDataset("carburation", "Dossiers de carburation", () => filterValidRows(Store.data.carburation || [], "carburation"), "carburation"),
  carburation_ordres: {
    module: "carburation",
    label: "Ordres servis (date d'exécution)",
    getRows: () => reportConso().ordres,
    fields: reportFieldsFromColumns(RAPPORT_CONSO_ORDRES_COLUMNS)
  },
  carburation_pompe: {
    module: "carburation",
    label: "Passages pompe",
    getRows: () => reportConso().pompe,
    fields: reportFieldsFromColumns(RAPPORT_CONSO_POMPE_COLUMNS)
  },
  carburation_route: {
    module: "carburation",
    label: "Fiches route",
    getRows: () => reportConso().route,
    fields: reportFieldsFromColumns(RAPPORT_CONSO_ROUTE_COLUMNS)
  },
  guerite: reportModuleDataset("guerite", "Mouvements de guérite", () => filterValidRows(Store.data.guerite || [], "guerite"), "guerite"),
  facturation: reportModuleDataset("facturation", "Factures", () => getFacturationExportRows(), "facturation_principale"),
  administration: reportModuleDataset("administration", "Dossiers d'administration", () => Store.data.administration || [], "administration")
};

/** Valeur brute d'un champ ; un objet FormSolution est ramené à son texte. */
function reportRawValue(row, key) {
  const v = row ? row[key] : undefined;
  if (v && typeof v === "object" && !Array.isArray(v)) return extractObjectText(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => (x && typeof x === "object" ? extractObjectText(x) : x)).filter(Boolean).join(", ") : null;
  return v;
}

/** "AAAA-MM-JJ…" ou "JJ/MM/AAAA…" → Date locale (minuit), sinon null. */
function reportParseDate(value) {
  const s = String(value ?? "");
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  return null;
}

function reportNumberValue(value) {
  if (value === undefined || value === null || value === "" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = String(value).trim();
  if (!/^-?[\d\s  .,]+(?:\s*(?:FCFA|XAF|F|L))?$/i.test(s)) return null;
  const n = parseAmount(s);
  return Number.isFinite(n) ? n : null;
}

/** Champs d'un module, déduits des lignes : même liste et mêmes libellés que les tableaux. */
function reportInferFields(ds, rows) {
  const keys = collectDynamicColumns(rows, ds.moduleKey === "carburation" ? "" : ds.moduleKey).filter(
    (k) => !(ds.moduleKey === "carburation" && k.toLowerCase() === "carburation")
  );
  // Les colonnes calculées à l'affichage (ex. « CLIENT » = code + nom) n'existent
  // pas dans les lignes : un champ jamais renseigné n'est pas proposé.
  return keys.map((key) => {
    const type = inferDynamicCellType(key);
    let nums = 0;
    let dates = 0;
    let filled = 0;
    for (const row of rows) {
      const v = reportRawValue(row, key);
      if (v === undefined || v === null || v === "") continue;
      filled++;
      if (reportNumberValue(v) !== null) nums++;
      if (reportParseDate(v)) dates++;
    }
    let detected = "text";
    if (type === "date" || (filled && dates / filled >= 0.8)) detected = "date";
    else if (type === "money" || type === "litres" || (type !== "ref" && filled && nums / filled >= 0.9)) detected = "number";
    return filled ? { key, label: getColumnHeaderLabel(ds.moduleKey, key), type: detected } : null;
  }).filter(Boolean);
}

function reportDataset(key) {
  const ds = REPORT_DATASETS[key];
  if (!ds) return null;
  const rows = ds.getRows() || [];
  const fields = ds.fields || reportInferFields(ds, rows);
  return { ...ds, key, rows, fields, fieldMap: new Map(fields.map((f) => [f.key, f])) };
}

/* ───────── Calcul ───────── */

const pad2 = (n) => String(n).padStart(2, "0");

/** Clé de regroupement + libellé lisible + clé de tri. */
function reportGroupValue(raw, field, granularity) {
  if (field && field.type === "date" && granularity) {
    const d = reportParseDate(raw);
    if (!d) return { key: "", label: "Non renseigné", sort: "" };
    if (granularity === "day") return { key: rapportDateKey(d), label: `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`, sort: rapportDateKey(d) };
    if (granularity === "month") return { key: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`, label: `${pad2(d.getMonth() + 1)}/${d.getFullYear()}`, sort: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` };
    if (granularity === "year") return { key: String(d.getFullYear()), label: String(d.getFullYear()), sort: String(d.getFullYear()) };
    // Semaine ISO, repérée par son lundi.
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const k = rapportDateKey(monday);
    return { key: k, label: `Semaine du ${pad2(monday.getDate())}/${pad2(monday.getMonth() + 1)}/${monday.getFullYear()}`, sort: k };
  }
  const s = raw === undefined || raw === null || raw === "" ? "" : String(raw).trim();
  return { key: s.toLowerCase(), label: s || "Non renseigné", sort: s.toLowerCase() };
}

function reportMatchesFilter(row, f, field) {
  const raw = reportRawValue(row, f.field);
  const empty = raw === undefined || raw === null || raw === "";
  if (f.op === "empty") return empty;
  if (f.op === "nempty") return !empty;
  const norm = (v) => stripAccents(String(v ?? "")).toLowerCase().trim();
  const value = f.value ?? "";
  if (f.op === "contains") return norm(raw).includes(norm(value));
  if (f.op === "ncontains") return !norm(raw).includes(norm(value));
  // Comparaisons : nombres, sinon dates, sinon texte.
  let a;
  let b;
  if (field && field.type === "number") {
    a = reportNumberValue(raw);
    b = reportNumberValue(value);
  } else if (field && field.type === "date") {
    a = reportParseDate(raw)?.getTime() ?? null;
    b = reportParseDate(value)?.getTime() ?? null;
  }
  if (a === undefined || b === null || b === undefined) {
    a = norm(raw);
    b = norm(value);
  }
  if (f.op === "eq") return a === b;
  if (f.op === "neq") return a !== b;
  if (a === null || a === "") return false;
  if (f.op === "gt") return a > b;
  if (f.op === "gte") return a >= b;
  if (f.op === "lt") return a < b;
  if (f.op === "lte") return a <= b;
  return true;
}

const reportMeasureId = (m) => (m.agg === "count" && !m.field ? "count" : `${m.agg}:${m.field}`);

function reportMeasureLabel(m, fieldMap) {
  if (m.label) return m.label;
  if (m.agg === "count" && !m.field) return "Nombre de lignes";
  const f = fieldMap.get(m.field);
  return `${REPORT_AGGS[m.agg]} · ${f ? f.label : m.field}`;
}

function reportAggregate(rows, m) {
  if (m.agg === "count") {
    return m.field ? rows.filter((r) => { const v = reportRawValue(r, m.field); return v !== undefined && v !== null && v !== ""; }).length : rows.length;
  }
  if (m.agg === "distinct") {
    return new Set(rows.map((r) => reportRawValue(r, m.field)).filter((v) => v !== undefined && v !== null && v !== "").map((v) => String(v).trim().toLowerCase())).size;
  }
  const nums = rows.map((r) => reportNumberValue(reportRawValue(r, m.field))).filter((n) => n !== null);
  if (!nums.length) return null;
  if (m.agg === "sum") return nums.reduce((s, n) => s + n, 0);
  if (m.agg === "avg") return nums.reduce((s, n) => s + n, 0) / nums.length;
  if (m.agg === "min") return Math.min(...nums);
  if (m.agg === "max") return Math.max(...nums);
  return null;
}

/**
 * Applique une définition au jeu de données.
 * @returns {{ columns:[{key,label,type}], rows:[{}], totals:[{label,value}], count, dataset }}
 */
function runReport(def) {
  const ds = reportDataset(def.dataset);
  if (!ds) return { error: "Jeu de données inconnu." };
  const rows = ds.rows.filter((row) => (def.filters || []).every((f) => reportMatchesFilter(row, f, ds.fieldMap.get(f.field))));

  if (def.mode === "detail") {
    const columns = (def.columns || [])
      .filter((k) => ds.fieldMap.has(k))
      .map((k) => {
        const f = ds.fieldMap.get(k);
        return { key: k, label: f.label, type: f.type === "number" ? "number" : f.type === "date" ? "mono" : inferDynamicCellType(k) === "badge" ? "badge" : "text" };
      });
    let out = rows.slice();
    if (def.sort && ds.fieldMap.has(def.sort.field)) {
      const f = ds.fieldMap.get(def.sort.field);
      out.sort((a, b) => reportCompare(reportSortValue(reportRawValue(a, f.key), f), reportSortValue(reportRawValue(b, f.key), f), def.sort.dir));
    }
    return { dataset: ds, columns, rawRows: out, rows: out.map((r) => reportFormatDetailRow(r, columns)), totals: [], count: out.length };
  }

  // Mode regroupé
  const groupBy = (def.groupBy || []).filter((g) => ds.fieldMap.has(g.field));
  const measures = (def.measures || []).filter((m) => (m.agg === "count" && !m.field) || ds.fieldMap.has(m.field));
  const groups = new Map();
  rows.forEach((row) => {
    const parts = groupBy.map((g) => reportGroupValue(reportRawValue(row, g.field), ds.fieldMap.get(g.field), g.granularity));
    const key = parts.map((p) => p.key).join("\u0001");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { parts, rows: [] }));
    g.rows.push(row);
  });

  const columns = [
    ...groupBy.map((g, i) => {
      const f = ds.fieldMap.get(g.field);
      return { key: `g${i}`, label: g.granularity ? `${f.label} (${REPORT_GRANULARITIES[g.granularity].toLowerCase()})` : f.label, type: "text" };
    }),
    ...measures.map((m) => ({ key: reportMeasureId(m), label: reportMeasureLabel(m, ds.fieldMap), type: "number" }))
  ];
  let out = [...groups.values()].map((g) => {
    const r = { _sort: {} };
    g.parts.forEach((p, i) => {
      r[`g${i}`] = p.label;
      r._sort[`g${i}`] = p.sort;
    });
    measures.forEach((m) => {
      r[reportMeasureId(m)] = reportAggregate(g.rows, m);
    });
    return r;
  });

  const sortKey = def.sort
    ? groupBy.findIndex((g) => g.field === def.sort.field) >= 0
      ? `g${groupBy.findIndex((g) => g.field === def.sort.field)}`
      : def.sort.field
    : groupBy.length ? "g0" : null;
  if (sortKey) {
    const dir = def.sort ? def.sort.dir : "asc";
    out.sort((a, b) => {
      const va = sortKey.startsWith("g") && a._sort[sortKey] !== undefined ? a._sort[sortKey] : a[sortKey];
      const vb = sortKey.startsWith("g") && b._sort[sortKey] !== undefined ? b._sort[sortKey] : b[sortKey];
      return reportCompare(va, vb, dir);
    });
  }

  // Totaux de la période filtrée (pas la somme des groupes : une moyenne ou
  // un nombre distinct se recalcule sur l'ensemble des lignes).
  const totals = measures.map((m) => ({ label: reportMeasureLabel(m, ds.fieldMap), value: reportAggregate(rows, m) }));
  return { dataset: ds, columns, rawRows: out, rows: out.map((r) => reportFormatGroupRow(r, columns)), totals, count: rows.length };
}

function reportSortValue(raw, field) {
  if (field.type === "number") return reportNumberValue(raw);
  if (field.type === "date") return reportParseDate(raw)?.getTime() ?? null;
  return raw === undefined || raw === null ? "" : stripAccents(String(raw)).toLowerCase();
}

function reportCompare(a, b, dir) {
  const s = dir === "desc" ? -1 : 1;
  if (a === b) return 0;
  if (a === null || a === undefined || a === "") return 1; // vides en fin
  if (b === null || b === undefined || b === "") return -1;
  return (a < b ? -1 : 1) * s;
}

const reportFmtNumber = (v) => (v === null || v === undefined ? "—" : formatNumber(v, Number.isInteger(v) ? 0 : 2));

function reportFormatGroupRow(r, columns) {
  const out = {};
  columns.forEach((c) => {
    out[c.key] = c.type === "number" ? reportFmtNumber(r[c.key]) : reportEsc(r[c.key]);
  });
  return out;
}

function reportFormatDetailRow(row, columns) {
  const out = {};
  columns.forEach((c) => {
    const v = reportRawValue(row, c.key);
    if (c.type === "number") out[c.key] = reportFmtNumber(reportNumberValue(v));
    else if (v === undefined || v === null || v === "") out[c.key] = "—";
    else if (typeof v === "boolean") out[c.key] = v ? "Oui" : "Non";
    else {
      const d = c.type === "mono" ? reportParseDate(v) : null;
      out[c.key] = d && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}` : reportEsc(v);
    }
  });
  return out;
}

/* ───────── Rapports enregistrés (API du Monitor) ───────── */

const ReportBuilderState = {
  reports: [],
  user: null,
  loaded: false,
  loading: null,
  currentId: null, // rapport ouvert (null = nouveau, non enregistré)
  draft: null, // { name, module, description, definition }
  editorOpen: false,
  lastResult: null
};

async function reportApi(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    /* corps vide */
  }
  if (!res.ok) {
    const msg =
      (data && data.message) ||
      (res.status === 401 ? "Session expirée : reconnectez-vous." : res.status === 403 ? "Action non autorisée." : `Erreur ${res.status}.`);
    throw new Error(msg);
  }
  return data;
}

async function loadSavedReports(force = false) {
  if (ReportBuilderState.loaded && !force) return;
  if (ReportBuilderState.loading) return ReportBuilderState.loading;
  ReportBuilderState.loading = reportApi("GET", "/api/reports")
    .then((data) => {
      ReportBuilderState.reports = data.reports || [];
      ReportBuilderState.user = data.user || null;
      ReportBuilderState.loaded = true;
    })
    .catch((err) => {
      notify(`Rapports enregistrés indisponibles : ${err.message}`, "warning");
    })
    .finally(() => {
      ReportBuilderState.loading = null;
    });
  return ReportBuilderState.loading;
}

function reportCanEdit() {
  return !!(ReportBuilderState.user && ReportBuilderState.user.canEdit);
}

function currentSavedReport() {
  return ReportBuilderState.reports.find((r) => r.id === ReportBuilderState.currentId) || null;
}

function newReportDraft(datasetKey = "carburation_ordres") {
  const ds = REPORT_DATASETS[datasetKey] || REPORT_DATASETS.carburation_ordres;
  return {
    name: "Nouveau rapport",
    module: ds.module,
    description: "",
    definition: { dataset: datasetKey, mode: "group", groupBy: [], measures: [{ agg: "count" }], filters: [], columns: [] }
  };
}

function openSavedReport(id) {
  const r = ReportBuilderState.reports.find((x) => x.id === id);
  if (!r) return;
  ReportBuilderState.currentId = r.id;
  ReportBuilderState.draft = JSON.parse(JSON.stringify({ name: r.name, module: r.module, description: r.description, definition: r.definition }));
  renderReportBuilder();
}

async function saveCurrentReport(asNew) {
  const d = ReportBuilderState.draft;
  if (!d) return;
  const existing = currentSavedReport();
  if (asNew || !existing || existing.isTemplate) {
    const name = prompt("Nom du rapport :", existing && existing.isTemplate ? `${d.name} (copie)` : d.name);
    if (!name || !name.trim()) return;
    d.name = name.trim();
  }
  d.module = (REPORT_DATASETS[d.definition.dataset] || {}).module || d.module;
  try {
    const data =
      asNew || !existing || existing.isTemplate
        ? await reportApi("POST", "/api/reports", d)
        : await reportApi("PUT", `/api/reports/${existing.id}`, d);
    await loadSavedReports(true);
    ReportBuilderState.currentId = data.report.id;
    notify(`Rapport « ${data.report.name} » enregistré.`, "success");
    renderReportBuilder();
  } catch (err) {
    notify(err.message, "danger");
  }
}

async function deleteCurrentReport() {
  const existing = currentSavedReport();
  if (!existing || existing.isTemplate) return;
  if (!confirm(`Supprimer le rapport « ${existing.name} » pour tous les utilisateurs ?`)) return;
  try {
    await reportApi("DELETE", `/api/reports/${existing.id}`);
    await loadSavedReports(true);
    ReportBuilderState.currentId = null;
    ReportBuilderState.draft = null;
    notify("Rapport supprimé.", "success");
    renderReportBuilder();
  } catch (err) {
    notify(err.message, "danger");
  }
}

/* ───────── Interface ───────── */

function reportDatasetOptions(selected) {
  const byModule = {};
  Object.entries(REPORT_DATASETS).forEach(([key, ds]) => {
    (byModule[ds.module] = byModule[ds.module] || []).push([key, ds.label]);
  });
  return Object.entries(byModule)
    .map(
      ([module, list]) =>
        `<optgroup label="${reportEsc(REPORT_MODULE_LABELS[module] || module)}">${list
          .map(([key, label]) => `<option value="${key}"${key === selected ? " selected" : ""}>${reportEsc(label)}</option>`)
          .join("")}</optgroup>`
    )
    .join("");
}

function reportFieldOptions(fields, selected, { filter, empty } = {}) {
  const list = filter ? fields.filter(filter) : fields;
  return (
    (empty ? `<option value="">${reportEsc(empty)}</option>` : "") +
    list
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label, "fr"))
      .map((f) => `<option value="${reportEsc(f.key)}"${f.key === selected ? " selected" : ""}>${reportEsc(f.label)}</option>`)
      .join("")
  );
}

const reportSelect = (attrs, options) => `<select class="form-select form-select-sm" ${attrs}>${options}</select>`;
const reportOptions = (map, selected) =>
  Object.entries(map)
    .map(([k, v]) => `<option value="${k}"${k === selected ? " selected" : ""}>${reportEsc(v)}</option>`)
    .join("");
const reportRemoveBtn = (attrs) =>
  `<button type="button" class="btn btn-sm btn-outline-secondary" ${attrs} aria-label="Retirer"><i class="bi bi-x-lg"></i></button>`;

function renderReportList() {
  const el = document.getElementById("report-list");
  if (!el) return;
  const groups = { true: [], false: [] };
  ReportBuilderState.reports.forEach((r) => groups[r.isTemplate].push(r));
  const option = (r) =>
    `<option value="${r.id}"${r.id === ReportBuilderState.currentId ? " selected" : ""}>${reportEsc(REPORT_MODULE_LABELS[r.module] || r.module)} — ${reportEsc(r.name)}</option>`;
  el.innerHTML =
    `<option value=""${ReportBuilderState.currentId === null ? " selected" : ""}>${ReportBuilderState.currentId === null && ReportBuilderState.draft ? "Rapport non enregistré" : "Choisir un rapport…"}</option>` +
    (groups.true.length ? `<optgroup label="Modèles fournis">${groups.true.map(option).join("")}</optgroup>` : "") +
    (groups.false.length ? `<optgroup label="Rapports partagés">${groups.false.map(option).join("")}</optgroup>` : "");
}

function renderReportEditor(ds) {
  const el = document.getElementById("report-editor");
  if (!el) return;
  el.hidden = !ReportBuilderState.editorOpen;
  if (!ReportBuilderState.editorOpen) return;
  const def = ReportBuilderState.draft.definition;
  const fields = ds ? ds.fields : [];
  const isDate = (key) => ds && ds.fieldMap.get(key)?.type === "date";
  const numeric = (f) => f.type === "number";

  const groupRows = def.groupBy
    .map(
      (g, i) => `<div class="report-editor__row">
        ${reportSelect(`data-rb="group-field" data-i="${i}" aria-label="Champ de regroupement"`, reportFieldOptions(fields, g.field))}
        ${isDate(g.field) ? reportSelect(`data-rb="group-gran" data-i="${i}" aria-label="Granularité"`, reportOptions(REPORT_GRANULARITIES, g.granularity || "")) : ""}
        ${reportRemoveBtn(`data-rb="group-del" data-i="${i}"`)}
      </div>`
    )
    .join("");
  const measureRows = def.measures
    .map(
      (m, i) => `<div class="report-editor__row">
        ${reportSelect(`data-rb="measure-agg" data-i="${i}" aria-label="Calcul"`, reportOptions(REPORT_AGGS, m.agg))}
        ${
          m.agg === "count"
            ? reportSelect(`data-rb="measure-field" data-i="${i}" aria-label="Champ"`, reportFieldOptions(fields, m.field || "", { empty: "toutes les lignes" }))
            : reportSelect(
                `data-rb="measure-field" data-i="${i}" aria-label="Champ"`,
                reportFieldOptions(fields, m.field || "", { filter: m.agg === "distinct" ? null : numeric, empty: "— champ —" })
              )
        }
        <input type="text" class="form-control form-control-sm" data-rb="measure-label" data-i="${i}" placeholder="Libellé (facultatif)" value="${reportEsc(m.label || "")}" />
        ${reportRemoveBtn(`data-rb="measure-del" data-i="${i}"`)}
      </div>`
    )
    .join("");
  const filterRows = def.filters
    .map(
      (f, i) => `<div class="report-editor__row">
        ${reportSelect(`data-rb="filter-field" data-i="${i}" aria-label="Champ filtré"`, reportFieldOptions(fields, f.field))}
        ${reportSelect(`data-rb="filter-op" data-i="${i}" aria-label="Condition"`, reportOptions(REPORT_FILTER_OPS, f.op))}
        ${
          f.op === "empty" || f.op === "nempty"
            ? ""
            : `<input type="${isDate(f.field) ? "date" : "text"}" class="form-control form-control-sm" data-rb="filter-value" data-i="${i}" placeholder="Valeur" value="${reportEsc(f.value || "")}" />`
        }
        ${reportRemoveBtn(`data-rb="filter-del" data-i="${i}"`)}
      </div>`
    )
    .join("");
  const columnChecks = fields
    .map(
      (f) => `<label class="report-editor__check"><input type="checkbox" data-rb="column" value="${reportEsc(f.key)}"${def.columns.includes(f.key) ? " checked" : ""} /> ${reportEsc(f.label)}</label>`
    )
    .join("");
  const sortChoices =
    def.mode === "detail"
      ? reportFieldOptions(fields, def.sort?.field || "", { empty: "ordre d'origine" })
      : `<option value="">ordre du regroupement</option>` +
        def.groupBy.map((g) => `<option value="${reportEsc(g.field)}"${def.sort?.field === g.field ? " selected" : ""}>${reportEsc(ds?.fieldMap.get(g.field)?.label || g.field)}</option>`).join("") +
        def.measures
          .map((m) => {
            const id = reportMeasureId(m);
            return `<option value="${reportEsc(id)}"${def.sort?.field === id ? " selected" : ""}>${reportEsc(ds ? reportMeasureLabel(m, ds.fieldMap) : id)}</option>`;
          })
          .join("");

  el.innerHTML = `
    <div class="report-editor__grid">
      <label class="report-editor__field"><span>Nom</span>
        <input type="text" class="form-control form-control-sm" data-rb="name" maxlength="120" value="${reportEsc(ReportBuilderState.draft.name)}" /></label>
      <label class="report-editor__field"><span>Données</span>
        ${reportSelect('data-rb="dataset"', reportDatasetOptions(def.dataset))}</label>
      <label class="report-editor__field"><span>Présentation</span>
        ${reportSelect('data-rb="mode"', reportOptions({ group: "Regroupé (totaux)", detail: "Détail (une ligne par élément)" }, def.mode))}</label>
      <label class="report-editor__field"><span>Description</span>
        <input type="text" class="form-control form-control-sm" data-rb="description" maxlength="500" value="${reportEsc(ReportBuilderState.draft.description || "")}" /></label>
    </div>
    ${
      def.mode === "group"
        ? `<fieldset class="report-editor__block"><legend>Regrouper par</legend>${groupRows || '<p class="report-editor__hint">Aucun regroupement : une seule ligne de totaux.</p>'}
            ${def.groupBy.length < 3 ? '<button type="button" class="btn btn-sm btn-link" data-rb="group-add"><i class="bi bi-plus-lg"></i> Ajouter un regroupement</button>' : ""}</fieldset>
           <fieldset class="report-editor__block"><legend>Mesures</legend>${measureRows}
            <button type="button" class="btn btn-sm btn-link" data-rb="measure-add"><i class="bi bi-plus-lg"></i> Ajouter une mesure</button></fieldset>`
        : `<fieldset class="report-editor__block"><legend>Colonnes</legend><div class="report-editor__checks">${columnChecks}</div></fieldset>`
    }
    <fieldset class="report-editor__block"><legend>Filtres</legend>${filterRows || '<p class="report-editor__hint">Toutes les lignes de la période.</p>'}
      <button type="button" class="btn btn-sm btn-link" data-rb="filter-add"><i class="bi bi-plus-lg"></i> Ajouter un filtre</button></fieldset>
    <fieldset class="report-editor__block"><legend>Tri</legend><div class="report-editor__row">
      ${reportSelect('data-rb="sort-field" aria-label="Trier par"', sortChoices)}
      ${reportSelect('data-rb="sort-dir" aria-label="Sens"', reportOptions({ asc: "croissant", desc: "décroissant" }, def.sort?.dir || "asc"))}
    </div></fieldset>`;
}

/** Applique une modification du formulaire à la définition en cours. */
function onReportEditorChange(e) {
  const t = e.target.closest("[data-rb]");
  if (!t || !ReportBuilderState.draft) return;
  const d = ReportBuilderState.draft;
  const def = d.definition;
  const i = Number(t.dataset.i);
  const action = t.dataset.rb;
  const isClick = e.type === "click";
  if (isClick !== (t.tagName === "BUTTON")) return;
  if (e.type === "input" && t.tagName !== "INPUT") return;
  if (e.type === "input" && t.type !== "text") return;

  switch (action) {
    case "name": d.name = t.value; renderReportList(); return; // pas de recalcul
    case "description": d.description = t.value; return;
    case "dataset": {
      def.dataset = t.value;
      d.module = REPORT_DATASETS[t.value]?.module || d.module;
      def.groupBy = [];
      def.measures = [{ agg: "count" }];
      def.filters = [];
      def.columns = [];
      def.sort = undefined;
      break;
    }
    case "mode":
      def.mode = t.value;
      def.sort = undefined;
      if (def.mode === "detail" && !def.columns.length) {
        const ds = reportDataset(def.dataset);
        def.columns = (ds ? ds.fields : []).slice(0, 8).map((f) => f.key);
      }
      if (def.mode === "group" && !def.measures.length) def.measures = [{ agg: "count" }];
      break;
    case "group-field": def.groupBy[i] = { field: t.value }; break;
    case "group-gran": def.groupBy[i].granularity = t.value || undefined; break;
    case "group-del": def.groupBy.splice(i, 1); break;
    case "group-add": {
      const ds = reportDataset(def.dataset);
      const f = ds && (ds.fields.find((x) => x.type === "text" && !def.groupBy.some((g) => g.field === x.key)) || ds.fields[0]);
      if (f) def.groupBy.push(f.type === "date" ? { field: f.key, granularity: "month" } : { field: f.key });
      break;
    }
    case "measure-agg": {
      const m = def.measures[i];
      m.agg = t.value;
      if (m.agg === "count") break;
      const ds = reportDataset(def.dataset);
      const f = ds && ds.fieldMap.get(m.field);
      if (m.agg !== "distinct" && (!f || f.type !== "number")) m.field = ds?.fields.find((x) => x.type === "number")?.key;
      if (m.agg === "distinct" && !m.field) m.field = ds?.fields[0]?.key;
      break;
    }
    case "measure-field": def.measures[i].field = t.value || undefined; break;
    case "measure-label": def.measures[i].label = t.value || undefined; scheduleReportRun(); return;
    case "measure-del": def.measures.splice(i, 1); break;
    case "measure-add": {
      const ds = reportDataset(def.dataset);
      const f = ds && ds.fields.find((x) => x.type === "number");
      def.measures.push(f ? { agg: "sum", field: f.key } : { agg: "count" });
      break;
    }
    case "filter-field": def.filters[i].field = t.value; break;
    case "filter-op": def.filters[i].op = t.value; break;
    case "filter-value": def.filters[i].value = t.value; scheduleReportRun(); return;
    case "filter-del": def.filters.splice(i, 1); break;
    case "filter-add": {
      const ds = reportDataset(def.dataset);
      if (ds && ds.fields[0]) def.filters.push({ field: ds.fields[0].key, op: "contains", value: "" });
      break;
    }
    case "column": {
      const set = new Set(def.columns);
      if (t.checked) set.add(t.value);
      else set.delete(t.value);
      // Ordre du catalogue (stable), pas l'ordre des clics.
      const ds = reportDataset(def.dataset);
      def.columns = (ds ? ds.fields.map((f) => f.key) : [...set]).filter((k) => set.has(k));
      break;
    }
    case "sort-field": def.sort = t.value ? { field: t.value, dir: def.sort?.dir || "asc" } : undefined; break;
    case "sort-dir": if (def.sort) def.sort.dir = t.value; break;
    default: return;
  }
  renderReportBuilder();
}

let reportRunTimer = null;
function scheduleReportRun() {
  clearTimeout(reportRunTimer);
  reportRunTimer = setTimeout(renderReportResult, 300);
}

function renderReportResult() {
  const d = ReportBuilderState.draft;
  const resume = document.getElementById("report-resume");
  const totalsEl = document.getElementById("report-totals");
  if (!d) {
    if (resume) resume.textContent = "Choisissez un rapport, ou créez-en un.";
    if (totalsEl) totalsEl.innerHTML = "";
    initPaginatedDynamicTable({ tbodyId: "tbody-report", theadId: "thead-report", rows: [], columns: [{ key: "x", label: "—" }] });
    return;
  }
  const result = runReport(d.definition);
  ReportBuilderState.lastResult = result;
  if (result.error) {
    if (resume) resume.textContent = result.error;
    return;
  }
  const { from, to } = getRapportPeriodBounds();
  if (resume) {
    resume.textContent =
      `${result.dataset.label} · du ${rapportFrDate(from)} au ${rapportFrDate(to)} · ` +
      `${formatNumber(result.count)} ligne${result.count > 1 ? "s" : ""} retenue${result.count > 1 ? "s" : ""}` +
      (d.definition.mode === "group" ? ` · ${formatNumber(result.rows.length)} groupe${result.rows.length > 1 ? "s" : ""}` : "");
  }
  if (totalsEl) {
    totalsEl.innerHTML = result.totals
      .map((t) => `<span class="report-total"><span class="report-total__label">${reportEsc(t.label)}</span> <strong>${reportFmtNumber(t.value)}</strong></span>`)
      .join("");
  }
  initPaginatedDynamicTable({
    theadId: "thead-report",
    tbodyId: "tbody-report",
    searchInputId: "search-report",
    countId: "search-report-count",
    paginationId: "pagination-report",
    rows: result.rows,
    columns: result.columns.map((c) => ({ ...c, label: reportEsc(c.label) })),
    pageSize: 100,
    csvBtnId: "btn-report-csv",
    pdfBtnId: "btn-report-pdf",
    title: d.name || "Rapport"
  });
}

function renderReportToolbar() {
  const existing = currentSavedReport();
  const canEdit = reportCanEdit();
  const show = (id, visible) => {
    const el = document.getElementById(id);
    if (el) el.hidden = !visible;
  };
  show("btn-report-save", canEdit && !!ReportBuilderState.draft && !(existing && existing.isTemplate));
  show("btn-report-save-as", canEdit && !!ReportBuilderState.draft);
  show("btn-report-delete", canEdit && !!existing && !existing.isTemplate);
  show("btn-report-new", true);
  const edit = document.getElementById("btn-report-edit");
  if (edit) {
    edit.hidden = !ReportBuilderState.draft;
    edit.setAttribute("aria-expanded", ReportBuilderState.editorOpen ? "true" : "false");
    edit.querySelector("span").textContent = ReportBuilderState.editorOpen ? "Masquer la composition" : "Composer";
  }
  const meta = document.getElementById("report-meta");
  if (meta) {
    meta.textContent = existing
      ? existing.isTemplate
        ? `Modèle fourni${existing.description ? " — " + existing.description : ""}${canEdit ? " · « Enregistrer sous » pour en faire une copie modifiable" : ""}`
        : `${existing.description ? existing.description + " · " : ""}Modifié par ${existing.updatedBy} le ${new Date(existing.updatedAt).toLocaleDateString("fr-FR")}`
      : ReportBuilderState.draft
        ? "Rapport non enregistré"
        : "";
  }
  const ro = document.getElementById("report-readonly-hint");
  if (ro) ro.hidden = canEdit || !ReportBuilderState.user;
}

function bindReportBuilder() {
  const root = document.getElementById("panel-report-builder");
  if (!root || root.dataset.bound) return;
  root.dataset.bound = "1";
  document.getElementById("report-list")?.addEventListener("change", (e) => {
    const id = Number(e.target.value);
    if (id) openSavedReport(id);
  });
  document.getElementById("btn-report-new")?.addEventListener("click", () => {
    const current = ReportBuilderState.draft?.definition.dataset;
    ReportBuilderState.currentId = null;
    ReportBuilderState.draft = newReportDraft(current);
    ReportBuilderState.editorOpen = true;
    renderReportBuilder();
  });
  document.getElementById("btn-report-edit")?.addEventListener("click", () => {
    ReportBuilderState.editorOpen = !ReportBuilderState.editorOpen;
    renderReportBuilder();
  });
  document.getElementById("btn-report-save")?.addEventListener("click", () => saveCurrentReport(false));
  document.getElementById("btn-report-save-as")?.addEventListener("click", () => saveCurrentReport(true));
  document.getElementById("btn-report-delete")?.addEventListener("click", deleteCurrentReport);
  const editor = document.getElementById("report-editor");
  editor?.addEventListener("change", onReportEditorChange);
  editor?.addEventListener("click", onReportEditorChange);
  editor?.addEventListener("input", onReportEditorChange);
}

/** Point d'entrée : onglet Rapports (re-rendu à chaque changement de période). */
async function renderReportBuilder() {
  bindReportBuilder();
  if (!ReportBuilderState.loaded) {
    await loadSavedReports();
    // Premier affichage : le premier modèle fourni.
    if (!ReportBuilderState.draft && ReportBuilderState.reports.length) {
      openSavedReport(ReportBuilderState.reports[0].id);
      return;
    }
  }
  reportConsoCache = null; // période ou données changées
  const ds = ReportBuilderState.draft ? reportDataset(ReportBuilderState.draft.definition.dataset) : null;
  renderReportList();
  renderReportToolbar();
  renderReportEditor(ds);
  renderReportResult();
}

/** Bouton « Rapports » d'un onglet de module : ouvre le générateur sur ce module. */
function openReportBuilderFor(module) {
  const first = ReportBuilderState.reports.find((r) => r.module === module);
  if (first) {
    ReportBuilderState.currentId = first.id;
    ReportBuilderState.draft = JSON.parse(JSON.stringify({ name: first.name, module: first.module, description: first.description, definition: first.definition }));
  } else {
    const key = Object.keys(REPORT_DATASETS).find((k) => REPORT_DATASETS[k].module === module) || "commande";
    ReportBuilderState.currentId = null;
    ReportBuilderState.draft = newReportDraft(key);
    ReportBuilderState.editorOpen = true;
  }
  switchTab("rapports");
  renderReportBuilder();
  document.getElementById("panel-report-builder")?.scrollIntoView({ block: "start" });
}

// Boutons « Rapports » des onglets de module (data-open-reports="<module>").
document.addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("[data-open-reports]") : null;
  if (btn) openReportBuilderFor(btn.dataset.openReports);
});
