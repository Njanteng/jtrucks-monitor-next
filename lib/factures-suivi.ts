/**
 * Suivi des factures émises par le Monitor : paiements (partiels ou total),
 * relances, litiges et rejet par le client.
 *
 * Table FormSolution `jtrucks_factures_suivi` (base data, schéma public), une
 * ligne par événement, lue et écrite avec la session de l'utilisateur (droit
 * STUDIO_DATASOURCE_EDIT, comme les factures) :
 *   id INTEGER PK, facture_id INTEGER, reference STRING(30), type STRING(20)
 *   (PAIEMENT, RELANCE, LITIGE, FIN_LITIGE, REJET), date_evenement DATE,
 *   montant DOUBLE, mode_paiement STRING(30), reference_paiement STRING(100),
 *   commentaire STRING(1000), created_by STRING(100), created_at DATETIME.
 *
 * Tout utilisateur qui facture peut saisir un événement ; seul son auteur le
 * supprime (sauf un rejet, définitif). Un rejet passe la facture au statut
 * REJETEE et libère ses lignes de jtrucks_facture (de nouveau facturables).
 * Factures suivies : Globale, Avance, Solde (ni avoir ni pro-forma).
 */
import {
  DataUpstreamError,
  deleteWhere,
  insertRows,
  readAllRows,
  tableFields,
  updateRows,
  utcDateTime,
  isoOfDateTime,
  validateRows,
  type Column,
  type DataSession,
  type Field,
  type Row,
} from "./formsolution-data";
import {
  FACTURES_TABLE,
  FROM_TABLE,
  FactureConflict,
  FactureNotFound,
  InvalidFacture,
  LIGNES_TABLE,
  NotAuthor,
  STATUT_EMISE,
  STATUT_REJETEE,
  doualaDay,
  exclusive,
  markLignes,
  readFactures,
  round2,
  str,
  num,
  toApi,
  undoMarks,
  type ApiFacture,
  type FactureType,
} from "./factures";

export const SUIVI_TABLE = "jtrucks_factures_suivi";
export const EVENEMENTS = ["PAIEMENT", "RELANCE", "LITIGE", "FIN_LITIGE", "REJET"] as const;
export type TypeEvenement = (typeof EVENEMENTS)[number];
/** Factures qui se suivent (une pro-forma n'est pas due, un avoir est un crédit). */
export const SUIVIES: FactureType[] = ["Globale", "Avance", "Solde"];

export type Evenement = {
  id: number;
  facture_id: number;
  reference: string;
  type: TypeEvenement;
  date: string;
  montant: number | null;
  mode_paiement: string;
  reference_paiement: string;
  commentaire: string;
  created_by: string;
  created_at: string | null;
};

export type EtatSuivi = {
  paye: number;
  reste: number;
  /** non_payee, partielle, payee, rejetee */
  etat: "non_payee" | "partielle" | "payee" | "rejetee";
  litige: boolean;
  relances: number;
  echue: boolean;
};

/* ───────── Lecture ───────── */

function toEvenement(r: Row): Evenement | null {
  const type = str(r.type) as TypeEvenement;
  if (!EVENEMENTS.includes(type)) return null;
  return {
    id: Number(r.id),
    facture_id: Number(r.facture_id),
    reference: str(r.reference),
    type,
    date: str(r.date_evenement).slice(0, 10),
    montant: num(r.montant),
    mode_paiement: str(r.mode_paiement),
    reference_paiement: str(r.reference_paiement),
    commentaire: str(r.commentaire),
    created_by: str(r.created_by),
    created_at: isoOfDateTime(r.created_at),
  };
}

const ordre = (a: Evenement, b: Evenement) => a.date.localeCompare(b.date) || (a.created_at || "").localeCompare(b.created_at || "") || a.id - b.id;

async function suiviFields(s: DataSession): Promise<Field[] | null> {
  try {
    return await tableFields(s, SUIVI_TABLE);
  } catch (err) {
    if (err instanceof DataUpstreamError && (err.status === 401 || err.status === 403)) throw err;
    return null;
  }
}

/** Événements de toutes les factures ; `disponible: false` si la table n'existe pas. */
export async function lireSuivi(s: DataSession): Promise<{ disponible: boolean; evenements: Evenement[] }> {
  if (!(await suiviFields(s))) return { disponible: false, evenements: [] };
  const t = await readAllRows(s, SUIVI_TABLE);
  return { disponible: true, evenements: t.rows.map(toEvenement).filter((e): e is Evenement => e !== null).sort(ordre) };
}

/** État d'une facture à partir de ses événements (mêmes règles qu'à l'écran). */
export function etatSuivi(f: Pick<ApiFacture, "statut" | "totaux" | "dateEcheance">, evenements: Evenement[], today = doualaDay()): EtatSuivi {
  let paye = 0;
  let litige = false;
  let relances = 0;
  for (const e of [...evenements].sort(ordre)) {
    if (e.type === "PAIEMENT") paye += e.montant ?? 0;
    else if (e.type === "RELANCE") relances++;
    else if (e.type === "LITIGE") litige = true;
    else if (e.type === "FIN_LITIGE") litige = false;
  }
  paye = round2(paye);
  const du = f.totaux.net_a_payer;
  const reste = round2(Math.max(0, du - paye));
  const etat = f.statut === STATUT_REJETEE ? "rejetee" : reste <= 0 ? "payee" : paye > 0 ? "partielle" : "non_payee";
  const echue = etat !== "rejetee" && etat !== "payee" && !!f.dateEcheance && f.dateEcheance < today;
  return { paye, reste, etat, litige, relances, echue };
}

/* ───────── Saisie ───────── */

export type EvenementInput = {
  type: TypeEvenement;
  date: string;
  montant: number | null;
  mode_paiement: string;
  reference_paiement: string;
  commentaire: string;
};

function text(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" && typeof v !== "number") throw new InvalidFacture(`${what} : texte attendu`);
  const t = String(v).trim();
  if (t.length > max) throw new InvalidFacture(`${what} : ${max} caractères au plus`);
  return t;
}

export function parseEvenement(body: unknown): EvenementInput {
  const b = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const type = b.type as TypeEvenement;
  if (!EVENEMENTS.includes(type)) throw new InvalidFacture("Type d'événement inconnu.");
  const date = text(b.date, 10, "Date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new InvalidFacture("Date : AAAA-MM-JJ attendue.");
  if (date > doualaDay()) throw new InvalidFacture("La date ne peut pas être dans le futur.");
  let montant: number | null = null;
  if (type === "PAIEMENT") {
    if (typeof b.montant !== "number" || !Number.isFinite(b.montant) || b.montant <= 0) throw new InvalidFacture("Montant du paiement : nombre positif attendu.");
    montant = round2(b.montant);
  }
  const ev: EvenementInput = {
    type,
    date,
    montant,
    mode_paiement: type === "PAIEMENT" ? text(b.mode_paiement, 30, "Mode de paiement") : "",
    reference_paiement: type === "PAIEMENT" ? text(b.reference_paiement, 100, "Référence du paiement") : "",
    commentaire: text(b.commentaire, 1000, "Commentaire"),
  };
  if (type === "PAIEMENT" && !ev.mode_paiement) throw new InvalidFacture("Indiquez le mode de paiement.");
  if ((type === "REJET" || type === "LITIGE") && !ev.commentaire) throw new InvalidFacture(type === "REJET" ? "Indiquez le motif du rejet." : "Indiquez l'objet du litige.");
  return ev;
}

async function contexte(s: DataSession, id: number) {
  const fields = await suiviFields(s);
  if (!fields) throw new InvalidFacture("Le suivi des factures n'est pas encore activé : contactez l'administrateur.");
  const t = await readFactures(s);
  const row = t.rows.find((r) => Number(r.id) === id);
  if (!row) throw new FactureNotFound(`Facture ${id} introuvable.`);
  const f = toApi(row);
  if (!f) throw new FactureConflict(`Facture ${id} illisible.`);
  const all = t.rows.map(toApi).filter((x): x is ApiFacture => x !== null);
  const evenements = (await readAllRows(s, SUIVI_TABLE)).rows.map(toEvenement).filter((e): e is Evenement => e !== null);
  return { fields, row, facture: f, all, evenements };
}

function nextId(rows: Row[]): number {
  return rows.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
}

/** Ajoute un événement au suivi de la facture `id` ; un rejet libère ses lignes. */
export function ajouterEvenement(s: DataSession, id: number, input: EvenementInput, login: string): Promise<Evenement> {
  return exclusive(async () => {
    const { fields, row, facture: f, all, evenements } = await contexte(s, id);
    if (!SUIVIES.includes(f.type)) throw new InvalidFacture("Seules les factures globales, d'avance et de solde se suivent.");
    if (f.statut === STATUT_REJETEE) throw new FactureConflict(`La facture ${f.reference} a été rejetée : son suivi est clos.`);
    if (f.statut !== STATUT_EMISE) throw new FactureConflict("Seule une facture émise se suit.");
    if (input.date < (f.contenu.emission?.date || "")) throw new InvalidFacture("La date est antérieure à l'émission de la facture.");
    const siens = evenements.filter((e) => e.facture_id === id);
    const etat = etatSuivi(f, siens);
    if (input.type === "PAIEMENT") {
      if (etat.reste <= 0) throw new InvalidFacture("Cette facture est déjà entièrement payée.");
      if ((input.montant ?? 0) > etat.reste) throw new InvalidFacture(`Le paiement dépasse le reste à payer (${etat.reste.toLocaleString("fr-FR")} FCFA).`);
    }
    if (input.type === "LITIGE" && etat.litige) throw new InvalidFacture("Un litige est déjà ouvert sur cette facture.");
    if (input.type === "FIN_LITIGE" && !etat.litige) throw new InvalidFacture("Aucun litige ouvert sur cette facture.");

    const ev: Row = {
      id: nextId((await readAllRows(s, SUIVI_TABLE)).rows),
      facture_id: id,
      reference: f.reference || null,
      type: input.type,
      date_evenement: input.date,
      montant: input.montant,
      mode_paiement: input.mode_paiement || null,
      reference_paiement: input.reference_paiement || null,
      commentaire: input.commentaire || null,
      created_by: login,
      created_at: utcDateTime(),
    };
    validateRows(fields, [ev]);
    const columns: Column[] = fields.map((x) => ({ name: x.name, type: x.type }));

    if (input.type !== "REJET") {
      await insertRows(s, SUIVI_TABLE, columns, [ev]);
      return toEvenement(ev)!;
    }

    // Rejet : contrôles, lignes libérées, facture REJETEE, puis l'événement.
    if (etat.paye > 0) throw new InvalidFacture("Des paiements sont enregistrés sur cette facture : elle ne peut plus être rejetée (établissez un avoir).");
    if (f.type === "Avance") {
      const solde = all.find((x) => x.type === "Solde" && x.statut !== STATUT_REJETEE && x.contenu.solde?.avance_id === f.id);
      if (solde) throw new FactureConflict(solde.reference ? `Rejetez d'abord la facture de solde ${solde.reference}.` : `Supprimez d'abord le brouillon de solde n° ${solde.id}.`);
    }
    let marked: Awaited<ReturnType<typeof markLignes>> = null;
    if (FROM_TABLE.includes(f.type)) {
      const rows = (await readAllRows(s, LIGNES_TABLE)).rows;
      const marks = new Map<string, { numero_facture: string | null; facturee: boolean | null; tva_ligne?: boolean | null }>();
      for (const l of f.contenu.lignes) {
        if (!l.identifiant) continue;
        const r = rows.find((x) => str(x.identifiant) === l.identifiant);
        // Ligne reprise ou corrigée ailleurs depuis l'émission : on n'y touche pas.
        if (r && str(r.numero_facture) === f.reference) {
          marks.set(l.identifiant, { numero_facture: null, facturee: false, tva_ligne: l.avant?.tva_ligne ?? (r.tva_ligne === null ? null : r.tva_ligne === true) });
        }
      }
      marked = await markLignes(s, rows, marks, (r) => str(r.numero_facture) === f.reference, { kind: "facture-rejet", id, reference: f.reference, by: login });
    }
    const factFields = await tableFields(s, FACTURES_TABLE);
    try {
      await updateRows(s, FACTURES_TABLE, factFields, [row], [{ ...row, statut: STATUT_REJETEE }], { kind: "facture-rejet", id, reference: f.reference, by: login });
    } catch (err) {
      if (!(await undoMarks(s, marked))) console.error(`[suivi] rejet ${f.reference} : lignes non restaurées`);
      throw err;
    }
    try {
      await insertRows(s, SUIVI_TABLE, columns, [ev]);
    } catch (err) {
      const back = await updateRows(s, FACTURES_TABLE, factFields, [{ ...row, statut: STATUT_REJETEE }], [row], { kind: "facture-rejet-annule", id, by: login }).then(() => true, () => false);
      const linesBack = await undoMarks(s, marked);
      if (!back || !linesBack) console.error(`[suivi] rejet ${f.reference} : remise en état incomplète (facture ${back}, lignes ${linesBack})`);
      throw err;
    }
    console.info(`[suivi] ${f.reference} rejetée par ${login}`);
    return toEvenement(ev)!;
  });
}

/** Supprime un événement saisi par erreur (son auteur seulement ; jamais un rejet). */
export function supprimerEvenement(s: DataSession, id: number, evenementId: number, login: string): Promise<void> {
  return exclusive(async () => {
    const { evenements } = await contexte(s, id);
    const ev = evenements.find((e) => e.id === evenementId && e.facture_id === id);
    if (!ev) throw new FactureNotFound("Événement introuvable.");
    if (ev.type === "REJET") throw new FactureConflict("Un rejet est définitif : il ne se supprime pas.");
    if (ev.created_by !== login) throw new NotAuthor(`Seul l'auteur de cet événement (${ev.created_by}) peut le supprimer.`);
    await deleteWhere(s, SUIVI_TABLE, { id: evenementId });
  });
}
