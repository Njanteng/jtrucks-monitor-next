/**
 * Rapport journalier de consommation de carburant : état des tables
 * FormSolution et clôture de la journée.
 *
 * Tables (état courant, sans historique) :
 *   jtrucks_reservoirs_carburant          id, qte_courante, stock_fermeture,
 *                                         qte_ordonnee_consommee, vanne, capacite, type
 *   jtrucks_voies_consommation_carburant  id, compteur_courant, compteur_precedent,
 *                                         type, lieu_usage
 * (sans le préfixe jtrucks_ sur les serveurs qui ont gardé les anciens noms)
 *
 * Seuls les réservoirs de type « Interne » (cuves, fûts) et les voies de type
 * « POMPE » entrent dans le rapport. Les calculs affichés (stock théorique,
 * écarts…) sont faits dans le navigateur (legacy-src/js/rapport-journalier.js) ;
 * le serveur ne fait que lire l'état et, à la clôture, écrire :
 *   réservoirs : stock_fermeture = qte_courante = quantité relevée (9),
 *                qte_ordonnee_consommee = vanne = 0
 *   pompes     : compteur_precedent = compteur_courant
 * La clôture est refusée si l'état a changé depuis l'aperçu (un passage à la
 * pompe entre-temps), pour ne jamais effacer une consommation non rapportée.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  DataForbidden,
  InvalidRows,
  RewriteError,
  backupDir,
  readTable,
  resolveTable,
  restore,
  rewriteTable,
  type DataSession,
  type Row,
  type RewriteResult,
} from "./formsolution-data";

/** Noms possibles, dans l'ordre : gm a renommé ses tables jtrucks_… le 30/12/2026. */
export const RESERVOIRS_TABLES = ["jtrucks_reservoirs_carburant", "reservoirs_carburant"];
export const VOIES_TABLES = ["jtrucks_voies_consommation_carburant", "voies_consommation_carburant"];
const tablesOf = (s: DataSession) => Promise.all([resolveTable(s, RESERVOIRS_TABLES), resolveTable(s, VOIES_TABLES)]);
export const CLOTURE_KIND = "cloture-carburation";
const CLOTURE_SUFFIX = "_cloture-carburation.json";

export type Reservoir = {
  id: string;
  qte_courante: number | null;
  stock_fermeture: number | null;
  qte_ordonnee_consommee: number | null;
  vanne: number | null;
  capacite: number | null;
};
export type Pompe = { id: string; compteur_courant: number | null; compteur_precedent: number | null };
export type Etat = { reservoirs: Reservoir[]; pompes: Pompe[] };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isInterne = (r: Row) => String(r.type ?? "").trim().toLowerCase() === "interne";
const isPompe = (r: Row) => String(r.type ?? "").trim().toUpperCase() === "POMPE";

/** Cuve 20 m³, cuve 30 m³, puis les autres (fûts) : ordre des colonnes du formulaire papier. */
function reservoirOrder(id: string): number {
  const m = id.toUpperCase().match(/^CUVE(\d+)/);
  return m ? Number(m[1]) : 1_000;
}

function toReservoir(r: Row): Reservoir {
  return {
    id: String(r.id),
    qte_courante: num(r.qte_courante),
    stock_fermeture: num(r.stock_fermeture),
    qte_ordonnee_consommee: num(r.qte_ordonnee_consommee),
    vanne: num(r.vanne),
    capacite: num(r.capacite),
  };
}

function toPompe(r: Row): Pompe {
  return { id: String(r.id), compteur_courant: num(r.compteur_courant), compteur_precedent: num(r.compteur_precedent) };
}

function etatOf(reservoirs: Row[], voies: Row[]): Etat {
  return {
    reservoirs: reservoirs
      .filter(isInterne)
      .map(toReservoir)
      .sort((a, b) => reservoirOrder(a.id) - reservoirOrder(b.id) || a.id.localeCompare(b.id)),
    pompes: voies
      .filter(isPompe)
      .map(toPompe)
      .sort((a, b) => a.id.localeCompare(b.id, "fr", { numeric: true })),
  };
}

export async function lireEtat(s: DataSession): Promise<Etat> {
  const [RESERVOIRS_TABLE, VOIES_TABLE] = await tablesOf(s);
  const [reservoirs, voies] = await Promise.all([readTable(s, RESERVOIRS_TABLE), readTable(s, VOIES_TABLE)]);
  return etatOf(reservoirs.rows, voies.rows);
}

/* ───────── Corps de la clôture ───────── */

/** Une seule réception par jour, datée du jour du rapport : un fournisseur, une quantité par réservoir. */
export type Reception = { date: string; fournisseur: string; quantites: Record<string, number> };
export type ClotureInput = {
  date: string;
  /** (9) Quantité relevée en litres, par réservoir Interne. */
  litres: Record<string, number>;
  /** (8) Jauge en cm (cuves) — conservée dans la sauvegarde seulement. */
  jauges: Record<string, number | null>;
  /** (7) null quand rien n'a été reçu. */
  reception: Reception | null;
  observations: string;
  /** État lu au moment de l'aperçu (contrôle de concurrence). */
  etat: Etat;
};

export class InvalidCloture extends Error {}
export class EtatModifie extends Error {}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new InvalidCloture(`${what} : texte attendu`);
  const s = v.trim();
  if (s.length > max) throw new InvalidCloture(`${what} : ${max} caractères au plus`);
  return s;
}

function litresOf(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 10_000_000) {
    throw new InvalidCloture(`${what} : nombre entier de litres attendu`);
  }
  return v;
}

function parseEtat(raw: unknown): Etat {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!Array.isArray(e.reservoirs) || !Array.isArray(e.pompes)) throw new InvalidCloture("état de l'aperçu manquant");
  return {
    reservoirs: e.reservoirs.slice(0, 50).map((r) => toReservoir((r || {}) as Row)),
    pompes: e.pompes.slice(0, 50).map((p) => toPompe((p || {}) as Row)),
  };
}

export function parseCloture(body: unknown): ClotureInput {
  if (!body || typeof body !== "object") throw new InvalidCloture("corps JSON attendu");
  const b = body as Record<string, unknown>;
  if (typeof b.date !== "string" || !DAY.test(b.date)) throw new InvalidCloture("date du rapport invalide");
  const etat = parseEtat(b.etat);
  const ids = new Set(etat.reservoirs.map((r) => r.id));

  const rawLitres = (b.litres && typeof b.litres === "object" ? b.litres : {}) as Record<string, unknown>;
  const litres: Record<string, number> = {};
  for (const id of ids) litres[id] = litresOf(rawLitres[id], `Quantité relevée (9) de ${id}`);

  const rawJauges = (b.jauges && typeof b.jauges === "object" ? b.jauges : {}) as Record<string, unknown>;
  const jauges: Record<string, number | null> = {};
  for (const id of ids) {
    const v = rawJauges[id];
    if (v === undefined || v === null || v === "") jauges[id] = null;
    else if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 10_000) jauges[id] = v;
    else throw new InvalidCloture(`Jauge (8) de ${id} : nombre de centimètres attendu`);
  }

  let reception: Reception | null = null;
  if (b.reception !== undefined && b.reception !== null) {
    if (typeof b.reception !== "object" || Array.isArray(b.reception)) throw new InvalidCloture("réception : objet attendu");
    const r = b.reception as Record<string, unknown>;
    const raw = (r.quantites && typeof r.quantites === "object" ? r.quantites : {}) as Record<string, unknown>;
    for (const id of Object.keys(raw)) if (!ids.has(id)) throw new InvalidCloture(`Réception : réservoir inconnu (${id})`);
    const quantites: Record<string, number> = {};
    for (const id of ids) {
      const v = raw[id];
      quantites[id] = v === undefined || v === null || v === "" ? 0 : litresOf(v, `Réception (7) de ${id}`);
    }
    const fournisseur = text(r.fournisseur, 120, "Réception : fournisseur");
    if (fournisseur || Object.values(quantites).some((q) => q > 0)) reception = { date: b.date, fournisseur, quantites };
  }

  return { date: b.date, litres, jauges, reception, observations: text(b.observations, 2000, "Observations"), etat };
}

/* ───────── Clôture ───────── */

function sameEtat(a: Etat, b: Etat): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

let enCours = false;

export type ClotureResult = { etat: Etat; sauvegardes: string[] };

/**
 * Écrit la clôture dans les deux tables. Une seule clôture à la fois sur ce
 * serveur. Si l'écriture des pompes échoue, les réservoirs sont remis dans
 * leur état d'avant (la table des pompes l'est déjà par rewriteTable).
 */
export async function cloturer(
  s: DataSession,
  input: ClotureInput,
  by: { login: string; name: string },
): Promise<ClotureResult> {
  if (enCours) throw new EtatModifie("Une clôture est déjà en cours. Réessayez dans un instant.");
  enCours = true;
  try {
    const meta = { kind: CLOTURE_KIND, by, closedAt: new Date().toISOString(), rapport: input };
    const [RESERVOIRS_TABLE, VOIES_TABLE] = await tablesOf(s);
    const voies = await readTable(s, VOIES_TABLE);
    const canonVoies = JSON.stringify(voies.rows);

    const reservoirs = await rewriteTable(
      s,
      RESERVOIRS_TABLE,
      (rows) => {
        // Relu juste avant d'écrire : l'aperçu doit correspondre exactement
        // à ce qui va être remis à zéro.
        if (!sameEtat(etatOf(rows, voies.rows), input.etat)) {
          throw new EtatModifie("Les stocks ou les compteurs ont changé depuis l'aperçu. Actualisez le rapport.");
        }
        return rows.map((r) => {
          if (!isInterne(r)) return r;
          const l = input.litres[String(r.id)];
          if (l === undefined) throw new InvalidRows(`Quantité relevée manquante pour ${String(r.id)}`);
          return { ...r, stock_fermeture: l, qte_courante: l, qte_ordonnee_consommee: 0, vanne: 0 };
        });
      },
      meta,
    );

    let pompes: RewriteResult;
    try {
      pompes = await rewriteTable(
        s,
        VOIES_TABLE,
        (rows) => {
          if (JSON.stringify(rows) !== canonVoies) {
            throw new EtatModifie("Les compteurs des pompes ont changé pendant la clôture. Actualisez le rapport.");
          }
          return rows.map((r) =>
            isPompe(r) && num(r.compteur_courant) !== null ? { ...r, compteur_precedent: r.compteur_courant } : r,
          );
        },
        meta,
      );
    } catch (err) {
      const restored = await restore(s, RESERVOIRS_TABLE, reservoirs.before);
      if (!restored) {
        throw new Error(
          `Clôture interrompue : les pompes n'ont pas été mises à jour et les réservoirs n'ont pas pu être restaurés (sauvegarde ${path.basename(reservoirs.backup)}).`,
        );
      }
      if (err instanceof DataForbidden) {
        throw new DataForbidden(err.what, " Clôture annulée : les réservoirs ont été remis dans leur état d'origine.");
      }
      if (err instanceof RewriteError && err.restored) {
        throw new RewriteError(`Clôture annulée, aucune table n'a changé. ${err.message}`, true, err.backup);
      }
      throw err;
    }
    const sauvegardes = [path.basename(reservoirs.backup), path.basename(pompes.backup)];
    // Journal des clôtures réussies (les sauvegardes existent aussi pour les
    // tentatives annulées) : sert à afficher la dernière clôture.
    try {
      const stamp = meta.closedAt.replace(/[:.]/g, "-");
      writeFileSync(path.join(backupDir(), `${stamp}${CLOTURE_SUFFIX}`), JSON.stringify({ ...meta, sauvegardes }, null, 1));
    } catch (err) {
      console.error("[rapport-journalier] journal de clôture non écrit :", err);
    }
    return { etat: etatOf(reservoirs.after, pompes.after), sauvegardes };
  } finally {
    enCours = false;
  }
}

/* ───────── Dernière clôture (lue dans les sauvegardes) ───────── */

export type DerniereCloture = { date: string; closedAt: string; by: string } | null;

export function derniereCloture(): DerniereCloture {
  let files: string[];
  try {
    files = readdirSync(backupDir()).filter((f) => f.endsWith(CLOTURE_SUFFIX)).sort().reverse();
  } catch {
    return null; // aucune sauvegarde encore
  }
  for (const f of files.slice(0, 20)) {
    try {
      const data = JSON.parse(readFileSync(path.join(backupDir(), f), "utf8")) as {
        kind?: string;
        closedAt?: string;
        by?: { name?: string; login?: string };
        rapport?: { date?: string };
      };
      if (data.kind === CLOTURE_KIND && data.rapport?.date && data.closedAt) {
        return { date: data.rapport.date, closedAt: data.closedAt, by: data.by?.name || data.by?.login || "" };
      }
    } catch {
      /* sauvegarde illisible : on passe à la précédente */
    }
  }
  return null;
}
