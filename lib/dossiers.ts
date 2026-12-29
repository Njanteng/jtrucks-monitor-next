/**
 * Modification des données d'un dossier FormSolution (datastore) depuis le
 * Monitor, avec la tâche planifiée `set_value_parametrable` (action SetValue).
 *
 *   Lecture   GET  /portal/rest/file/{uuid}         en-tête du dossier (nom, application, état)
 *             GET  /portal/rest/file/{uuid}/data    datastore XML (Accept application/xml)
 *   Écriture  POST /portal/rest/task/set_value_parametrable/execute
 *                  ?file_name=<nom>&path=A|B|c&value=<valeur>&type=<classe>
 *
 * Constaté sur citizen et gm (2026-12-29) :
 *   - un champ par appel, réponse 200 vide, effet immédiat ; session de
 *     l'utilisateur + X-CSRF-Token ;
 *   - `type` est recopié tel quel dans l'attribut class du champ : on envoie
 *     la classe lue dans le datastore (String, Integer, Date, Boolean…) ;
 *   - la tâche ne change ni l'étape, ni l'état, ni lastUpdate du dossier.
 *
 * Règles (choix de l'utilisateur) :
 *   - seuls les dossiers terminés (workflowStatus DONE) et non archivés ;
 *   - tous les champs, sauf une liste protégée (protection()) ;
 *   - la copie d'un champ sous FS|JTrucks… (qui sert aux vues) est modifiée
 *     en même temps que le champ, et inversement ;
 *   - aucun recalcul ; chaque modification est inscrite dans
 *     jtrucks_modifications_dossiers.
 * Avant d'écrire, le dossier est relu : une valeur changée entre-temps
 * arrête tout (conflit). Après écriture, il est relu et comparé ; au moindre
 * écart, les champs déjà modifiés reprennent leur ancienne valeur.
 */
import { randomUUID } from "node:crypto";
import {
  DataForbidden,
  DataSessionExpired,
  DataUpstreamError,
  expectOk,
  insertRows,
  portalCall,
  readAllRows,
  utcDateTime,
  type Column,
  type DataSession,
  type Row,
} from "./formsolution-data";
import { json } from "./http";

export const SET_VALUE_TASK = "set_value_parametrable";
export const JOURNAL_TABLE = "jtrucks_modifications_dossiers";
const FS_ROOT = "FS";
/** Taille des colonnes ancienne_valeur / nouvelle_valeur ; la valeur passe aussi dans l'URL de la tâche. */
const MAX_VALUE = 2000;
const MAX_CHANGES = 100;

/* ───────── Erreurs ───────── */

export class InvalidChange extends Error {}
export class DossierNotFound extends Error {}
export class DossierLocked extends Error {}
export class DossierConflict extends Error {}
/** La tâche a échoué ; `restored` : les champs déjà modifiés ont repris leur valeur. */
export class ApplyError extends Error {
  constructor(message: string, readonly resultats: Resultat[], readonly restored: boolean) {
    super(message);
  }
}

export function dossierFailure(err: unknown): Response {
  if (err instanceof InvalidChange) return json({ error: "invalid", message: err.message }, 400);
  if (err instanceof DossierNotFound) return json({ error: "not_found", message: err.message }, 404);
  if (err instanceof DossierLocked) return json({ error: "locked", message: err.message }, 409);
  if (err instanceof DossierConflict) return json({ error: "conflict", message: err.message }, 409);
  if (err instanceof ApplyError) return json({ error: "apply_failed", message: err.message, resultats: err.resultats, restored: err.restored }, 502);
  if (err instanceof DataSessionExpired) return json({ error: "unauthorized", message: err.message }, 401);
  if (err instanceof DataForbidden) return json({ error: "forbidden", message: err.message }, 403);
  if (err instanceof DataUpstreamError) return json({ error: "upstream", message: err.message }, err.status);
  console.error("[dossiers]", err);
  return json({ error: "server_error", message: "Erreur inattendue." }, 500);
}

/* ───────── Datastore XML ───────── */

export type Champ = {
  /** Chemin FormSolution (A|B|c) ; dans une liste : A|Lignes[0]|c (lecture seule). */
  path: string;
  classe: string;
  valeur: string;
  /** Raison pour laquelle le champ ne se modifie pas, sinon "". */
  protege: string;
  /** Copies (FS ↔ branche principale) modifiées avec ce champ. */
  copies: string[];
};

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

type Leaf = { segs: string[]; classe: string; valeur: string; liste: boolean };

/**
 * Feuilles du datastore (éléments qui portent un attribut class). Les
 * éléments `item` sont des éléments de liste : leur index est noté [i].
 */
export function parseDatastore(xml: string): Leaf[] {
  const body = xml
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
  const leaves: Leaf[] = [];
  type Frame = { name: string; classe: string | null; text: string; counts: Map<string, number>; label: string; liste: boolean };
  const stack: Frame[] = [];
  const re = /<(\/?)([A-Za-z_][\w.\-]*)((?:\s+[\w:.\-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  const open = (name: string, attrs: string): Frame => {
    const parent = stack[stack.length - 1];
    const cm = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    let label = name;
    let liste = !!parent && parent.liste;
    if (parent) {
      const n = parent.counts.get(name) ?? 0;
      parent.counts.set(name, n + 1);
      if (name === "item") {
        label = `[${n}]`;
        liste = true;
      }
    }
    return { name, classe: cm ? (cm[1] ?? cm[2]) : null, text: "", counts: new Map(), label, liste };
  };
  const close = (f: Frame) => {
    if (f.classe === null || stack.length === 0) return; // racine dataStore ou branche
    const segs: string[] = [];
    for (const x of stack.slice(1)) {
      if (x.label.startsWith("[") && segs.length) segs[segs.length - 1] += x.label;
      else segs.push(x.label);
    }
    if (f.label.startsWith("[") && segs.length) segs[segs.length - 1] += f.label;
    else segs.push(f.label);
    leaves.push({ segs, classe: f.classe, valeur: decode(f.text), liste: f.liste });
  };
  while ((m = re.exec(body))) {
    if (m[5] !== undefined) {
      if (stack.length) stack[stack.length - 1].text += m[5];
      continue;
    }
    const [, slash, name, attrs, self] = m;
    if (slash) {
      const f = stack.pop();
      if (!f || f.name !== name) throw new DataUpstreamError("Datastore illisible (balises mal fermées).");
      close(f);
    } else {
      const f = open(name, attrs);
      if (self) close(f);
      else stack.push(f);
    }
  }
  if (stack.length) throw new DataUpstreamError("Datastore illisible (balises non fermées).");
  return leaves;
}

/* ───────── Champs protégés ───────── */

const SUPPORTED = new Set(["String", "Integer", "Long", "Double", "Float", "BigDecimal", "Date", "Boolean"]);

/** Raison de la protection d'un champ, ou "" s'il se modifie. */
export function protection(leaf: Leaf, fileName: string): string {
  const leafName = leaf.segs[leaf.segs.length - 1].replace(/\[\d+\]$/, "");
  if (leaf.liste) return "Élément de liste : non modifiable depuis le Monitor";
  if (leaf.segs.some((s) => /^jsys/i.test(s))) return "Champ système";
  if (/(^|_)(statut|status|decision|décision|etat|état)(_|$)/i.test(leafName)) return "Statut ou décision";
  if (/(^|_)(id|login)$/i.test(leafName)) return "Identifiant de connexion";
  if (/compteur|counter|sequen[cs]e/i.test(leafName)) return "Compteur";
  if (/^(name|file_?name|numero_dossier)$/i.test(leafName) || (fileName && leaf.valeur.trim() === fileName)) return "Numéro du dossier";
  if (!SUPPORTED.has(leaf.classe)) return `Type ${leaf.classe} non pris en charge`;
  return "";
}

const pathOf = (l: Leaf) => l.segs.join("|");
const leafNameOf = (l: Leaf) => l.segs[l.segs.length - 1];

/** Copies d'un champ : même nom de champ et même valeur, de l'autre côté (FS ↔ branche principale). */
function copiesOf(leaf: Leaf, all: Leaf[]): Leaf[] {
  if (leaf.liste) return [];
  const inFs = leaf.segs[0] === FS_ROOT;
  return all.filter((o) => o !== leaf && !o.liste && (o.segs[0] === FS_ROOT) !== inFs && leafNameOf(o) === leafNameOf(leaf) && o.valeur === leaf.valeur);
}

export function champsOf(leaves: Leaf[], fileName: string): Champ[] {
  return leaves.map((l) => ({
    path: pathOf(l),
    classe: l.classe,
    valeur: l.valeur,
    protege: protection(l, fileName),
    copies: copiesOf(l, leaves).filter((c) => !protection(c, fileName)).map(pathOf),
  }));
}

/* ───────── Valeurs ───────── */

/** Valeur saisie → texte écrit dans le datastore pour cette classe, ou erreur. */
export function normalizeValue(classe: string, raw: unknown): string {
  const v = typeof raw === "number" || typeof raw === "boolean" ? String(raw) : typeof raw === "string" ? raw : null;
  if (v === null) throw new InvalidChange("Valeur manquante.");
  const t = v.trim();
  switch (classe) {
    case "Integer":
    case "Long":
      if (!/^-?\d{1,18}$/.test(t)) throw new InvalidChange(`« ${v} » n'est pas un nombre entier.`);
      return String(Number(t));
    case "Double":
    case "Float":
    case "BigDecimal": {
      const n = Number(t.replace(",", "."));
      if (!t || !Number.isFinite(n)) throw new InvalidChange(`« ${v} » n'est pas un nombre.`);
      return String(n);
    }
    case "Date": {
      const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
      if (!m || !d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new InvalidChange(`« ${v} » n'est pas une date (AAAA-MM-JJ).`);
      return t;
    }
    case "Boolean":
      if (!/^(true|false)$/i.test(t)) throw new InvalidChange(`« ${v} » : Oui ou Non attendu.`);
      return t.toLowerCase();
    case "String":
      if (v.length > MAX_VALUE) throw new InvalidChange(`Texte trop long (${v.length} caractères, ${MAX_VALUE} au plus).`);
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) throw new InvalidChange("Le texte contient des caractères de contrôle.");
      return v;
    default:
      throw new InvalidChange(`Type ${classe} non pris en charge.`);
  }
}

/** Deux valeurs du datastore sont-elles égales (nombres comparés en nombres) ? */
function sameValue(classe: string, a: string, b: string): boolean {
  if (["Integer", "Long", "Double", "Float", "BigDecimal"].includes(classe)) return a.trim() !== "" && b.trim() !== "" ? Number(a) === Number(b) : a.trim() === b.trim();
  if (classe === "Boolean") return a.trim().toLowerCase() === b.trim().toLowerCase();
  return a === b;
}

/* ───────── Lecture d'un dossier ───────── */

export type DossierInfo = {
  uuid: string;
  name: string;
  application: string;
  step: string;
  stepDescription: string;
  workflowStatus: string;
  status: string;
  lastUpdate: string;
  /** "" si le dossier se modifie, sinon la raison. */
  verrou: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID.test(v);

function verrouOf(workflowStatus: string, status: string): string {
  if (status === "ARCHIVED") return "Dossier archivé : il ne se modifie plus.";
  if (workflowStatus !== "DONE") return "Seuls les dossiers terminés se modifient depuis le Monitor.";
  return "";
}

async function readInfo(s: DataSession, uuid: string): Promise<DossierInfo> {
  const res = await portalCall(s, "GET", `/rest/file/${uuid}`);
  if (res.status === 404 || res.status === 400) throw new DossierNotFound("Dossier introuvable (ou accès refusé).");
  await expectOk(res, "Lecture du dossier");
  const f = (await res.json()) as Record<string, unknown>;
  const app = (f.application ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const workflowStatus = str(f.workflowStatus);
  const status = str(f.status);
  return {
    uuid: str(f.uuid) || uuid,
    name: str(f.name),
    application: str(app.name),
    step: str(f.step),
    stepDescription: str(f.stepDescription),
    workflowStatus,
    status,
    lastUpdate: str(f.lastUpdate),
    verrou: verrouOf(workflowStatus, status),
  };
}

async function readLeaves(s: DataSession, uuid: string): Promise<Leaf[]> {
  const res = await portalCall(s, "GET", `/rest/file/${uuid}/data`, { accept: "application/xml" });
  if (res.status === 404 || res.status === 400) throw new DossierNotFound("Données du dossier introuvables.");
  await expectOk(res, "Lecture des données du dossier");
  return parseDatastore(await res.text());
}

export async function lireDossier(s: DataSession, uuid: string): Promise<{ dossier: DossierInfo; champs: Champ[] }> {
  const [dossier, leaves] = await Promise.all([readInfo(s, uuid), readLeaves(s, uuid)]);
  return { dossier, champs: champsOf(leaves, dossier.name) };
}

/* ───────── Modification ───────── */

export type ChangeInput = { path: string; valeur: unknown; attendu: unknown };
export type Resultat = { path: string; classe: string; ancienne: string; nouvelle: string; copieDe: string; resultat: "OK" | "ECHEC" | "ANNULEE" | "NON_FAITE" | "RESTAURATION_ECHEC"; message: string };

export function parseChanges(body: unknown): ChangeInput[] {
  const list = body && typeof body === "object" ? (body as Record<string, unknown>).changes : null;
  if (!Array.isArray(list) || !list.length) throw new InvalidChange("Aucune modification.");
  if (list.length > MAX_CHANGES) throw new InvalidChange(`Trop de modifications à la fois (${MAX_CHANGES} au plus).`);
  const seen = new Set<string>();
  return list.map((c) => {
    const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    const path = typeof o.path === "string" ? o.path.trim() : "";
    if (!path || path.length > 500 || !/^[A-Za-z_][\w.\-]*(\|[A-Za-z_][\w.\-]*)*$/.test(path)) throw new InvalidChange(`Champ invalide : ${path || "(vide)"}.`);
    if (seen.has(path)) throw new InvalidChange(`Champ en double : ${path}.`);
    seen.add(path);
    return { path, valeur: o.valeur, attendu: o.attendu };
  });
}

/** Une modification par dossier à la fois (même instance du Monitor). */
const queues = new Map<string, Promise<unknown>>();
function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

async function setValue(s: DataSession, fileName: string, path: string, value: string, classe: string): Promise<void> {
  const q = new URLSearchParams({ file_name: fileName, path, value, type: classe });
  const res = await portalCall(s, "POST", `/rest/task/${SET_VALUE_TASK}/execute?${q}`);
  if (res.status === 404) throw new DataUpstreamError(`Tâche ${SET_VALUE_TASK} introuvable sur FormSolution.`, 502);
  await expectOk(res, `Tâche ${SET_VALUE_TASK} (${path})`);
}

type Plan = { path: string; classe: string; ancienne: string; nouvelle: string; copieDe: string };

/**
 * Applique les modifications. Retourne les résultats, le lot et si le
 * journal a pu être écrit. Lève ApplyError si la tâche a échoué (les champs
 * déjà modifiés ont alors été remis, si possible).
 */
export async function modifierDossier(s: DataSession, uuid: string, changes: ChangeInput[], login: string): Promise<{ lot: string; dossier: DossierInfo; resultats: Resultat[]; journal: boolean; journalErreur: string }> {
  return exclusive(uuid, async () => {
    const [dossier, leaves] = await Promise.all([readInfo(s, uuid), readLeaves(s, uuid)]);
    if (dossier.verrou) throw new DossierLocked(dossier.verrou);
    const byPath = new Map(leaves.map((l) => [pathOf(l), l]));

    // Contrôles, puis copies FS ↔ branche principale.
    const plan: Plan[] = [];
    const planned = new Set<string>();
    for (const c of changes) {
      const leaf = byPath.get(c.path);
      if (!leaf) throw new InvalidChange(`Champ absent du dossier : ${c.path}.`);
      const why = protection(leaf, dossier.name);
      if (why) throw new InvalidChange(`${c.path} : ${why}.`);
      if (typeof c.attendu !== "string" || !sameValue(leaf.classe, leaf.valeur, c.attendu)) {
        throw new DossierConflict(`${c.path} a changé depuis l'ouverture du dossier (valeur actuelle : « ${leaf.valeur} »). Rouvrez le dossier.`);
      }
      const nouvelle = normalizeValue(leaf.classe, c.valeur);
      if (sameValue(leaf.classe, leaf.valeur, nouvelle)) continue;
      plan.push({ path: c.path, classe: leaf.classe, ancienne: leaf.valeur, nouvelle, copieDe: "" });
      planned.add(c.path);
    }
    for (const p of [...plan]) {
      for (const copy of copiesOf(byPath.get(p.path)!, leaves)) {
        const cp = pathOf(copy);
        if (planned.has(cp) || protection(copy, dossier.name)) continue;
        // La copie peut avoir une autre classe (ex. Integer / Double) : la valeur doit lui convenir.
        let nouvelle: string;
        try {
          nouvelle = normalizeValue(copy.classe, p.nouvelle);
        } catch (e) {
          throw new InvalidChange(`${p.path} : la copie ${cp} (${copy.classe}) n'accepte pas cette valeur (${(e as Error).message}).`);
        }
        plan.push({ path: cp, classe: copy.classe, ancienne: copy.valeur, nouvelle, copieDe: p.path });
        planned.add(cp);
      }
    }
    if (!plan.length) throw new InvalidChange("Aucune valeur n'a changé.");

    const lot = randomUUID();
    const resultats: Resultat[] = plan.map((p) => ({ ...p, resultat: "NON_FAITE", message: "" }));
    let failure = "";
    for (const r of resultats) {
      try {
        await setValue(s, dossier.name, r.path, r.nouvelle, r.classe);
        r.resultat = "OK";
      } catch (e) {
        if (e instanceof DataSessionExpired) throw e;
        r.resultat = "ECHEC";
        r.message = (e as Error).message;
        failure = `${r.path} : ${r.message}`;
        break;
      }
    }
    // Relecture : chaque valeur (et sa classe) doit être celle demandée.
    if (!failure) {
      const after = new Map((await readLeaves(s, uuid)).map((l) => [pathOf(l), l]));
      for (const r of resultats) {
        const l = after.get(r.path);
        if (!l || l.classe !== r.classe || !sameValue(r.classe, l.valeur, r.nouvelle)) {
          r.resultat = "ECHEC";
          r.message = l ? `relu « ${l.valeur} » (${l.classe})` : "champ absent après modification";
          failure = `${r.path} : valeur non enregistrée (${r.message})`;
        }
      }
    }
    let restored = true;
    if (failure) {
      // Les champs modifiés reprennent leur ancienne valeur, dans l'ordre inverse.
      for (const r of [...resultats].reverse()) {
        if (r.resultat !== "OK" && !(r.resultat === "ECHEC" && r.message.startsWith("relu"))) continue;
        try {
          await setValue(s, dossier.name, r.path, r.ancienne, r.classe);
          if (r.resultat === "OK") r.resultat = "ANNULEE";
        } catch (e) {
          restored = false;
          r.resultat = "RESTAURATION_ECHEC";
          r.message = `${r.message ? r.message + " ; " : ""}remise impossible : ${(e as Error).message}`;
        }
      }
    }
    const j = await journaliser(s, lot, dossier, resultats, login);
    if (failure) {
      throw new ApplyError(
        `La modification a échoué (${failure}). ${restored ? "Les champs déjà modifiés ont repris leur ancienne valeur." : "ATTENTION : certains champs n'ont pas pu être remis, voir le détail."}${j.ok ? "" : " Le journal n'a pas pu être écrit."}`,
        resultats,
        restored,
      );
    }
    return { lot, dossier, resultats, journal: j.ok, journalErreur: j.error };
  });
}

/* ───────── Journal ───────── */

const JOURNAL_COLUMNS: Column[] = ["id", "lot", "dossier", "uuid", "application", "champ", "ancienne_valeur", "nouvelle_valeur", "type", "resultat", "message", "auteur", "date"].map((name) => ({ name, type: "" }));
let journalQueue: Promise<unknown> = Promise.resolve();

/** Écrit une ligne par champ tenté ; ne lève pas (la modification est déjà faite). */
async function journaliser(s: DataSession, lot: string, d: DossierInfo, resultats: Resultat[], login: string): Promise<{ ok: boolean; error: string }> {
  const rows = resultats.filter((r) => r.resultat !== "NON_FAITE");
  if (!rows.length) return { ok: true, error: "" };
  const run = journalQueue.catch(() => undefined).then(async () => {
    const t = await readAllRows(s, JOURNAL_TABLE);
    let id = t.rows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
    const date = utcDateTime();
    const cut = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1) + "…" : v);
    const out: Row[] = rows.map((r) => ({
      id: ++id,
      lot,
      dossier: d.name,
      uuid: d.uuid,
      application: d.application,
      champ: r.path,
      ancienne_valeur: cut(r.ancienne, 4000),
      nouvelle_valeur: cut(r.nouvelle, 4000),
      type: r.classe,
      resultat: r.resultat,
      message: cut([r.copieDe ? `copie de ${r.copieDe}` : "", r.message].filter(Boolean).join(" ; "), 1000) || null,
      auteur: login,
      date,
    }));
    await insertRows(s, JOURNAL_TABLE, JOURNAL_COLUMNS, out);
  });
  journalQueue = run;
  try {
    await run;
    return { ok: true, error: "" };
  } catch (e) {
    console.error("[dossiers] journal", e);
    return { ok: false, error: (e as Error).message };
  }
}

export type JournalEntry = { id: number; lot: string; champ: string; ancienne: string; nouvelle: string; type: string; resultat: string; message: string; auteur: string; date: string };

/** Modifications déjà faites sur ce dossier depuis le Monitor (les plus récentes d'abord). */
export async function journalDossier(s: DataSession, uuid: string, max = 200): Promise<JournalEntry[]> {
  const t = await readAllRows(s, JOURNAL_TABLE);
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return t.rows
    .filter((r) => str(r.uuid) === uuid)
    .map((r) => ({ id: Number(r.id), lot: str(r.lot), champ: str(r.champ), ancienne: str(r.ancienne_valeur), nouvelle: str(r.nouvelle_valeur), type: str(r.type), resultat: str(r.resultat), message: str(r.message), auteur: str(r.auteur), date: str(r.date) }))
    .sort((a, b) => b.id - a.id)
    .slice(0, max);
}
