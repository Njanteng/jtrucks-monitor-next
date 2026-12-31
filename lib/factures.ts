/**
 * Établissement des factures dans le Monitor (reprise du module FormPublisher
 * « JTrucks_facturation », projet 18399 sur citizen-developer).
 *
 * Circuit : BROUILLON (modifiable, supprimable) → ÉMISE (définitive), par
 * l'auteur du brouillon. Pas de validation ni de correction. Une facture
 * émise se suit ensuite (lib/factures-suivi.ts : paiements, relances,
 * litiges, rejet par le client → statut REJETEE, lignes libérées).
 *
 * Lignes : celles de jtrucks_facture (identifiant), plus des lignes saisies
 * dans la facture seule (identifiant null). Une ligne de charge a un
 * identifiant en « -DECARG<n> » ; les autres sont du transport. Transport
 * d'une commande et transport de ses voyages s'excluent : dès que l'un est
 * facturé (ou réservé), l'autre est bloqué (même numero_commande).
 *
 * Client absent de la table clients : facturé comme client divers (tous les
 * types), numéroté sur le compteur du client « Clients Divers » (code DIV).
 *
 * Tables FormSolution (base data, schéma public), lues et écrites avec la
 * session de l'utilisateur (droit STUDIO_DATASOURCE_EDIT) :
 *   jtrucks_factures_emises  une ligne par facture du Monitor (en-tête +
 *                            contenu JSON : lignes, client, mentions…)
 *   jtrucks_facture          lignes à facturer (une par voyage, commande…).
 *                            Une ligne est libre si facturee est faux et
 *                            numero_facture vide. Un brouillon la réserve :
 *                            facturee = vrai, numero_facture = « BROUILLON-<id> » ;
 *                            l'émission y met la référence de la facture.
 *   jtrucks_clients / clients / liste_clients_gm
 *                            compteurs de numéros par client et par type
 *                            (compteur_facture_globale, _avance, _avoir,
 *                            _proforma) : le premier des deux noms qui existe.
 *   jtrucks_banques / banques / gm_db_coordonnes_bancaires   banque + RIB (idem).
 *                            (gm a renommé ses tables jtrucks_… le 30/12/2026)
 *   jtrucks_unites           unités proposées.
 *   jtrucks_caisse           contrôle de la pièce de caisse d'une avance
 *                            (requête nommée jtrucks_verification_piece).
 *
 * Référence (comme le module) : numéro sur 3 chiffres + marquage + "/" + année
 * sur 2 chiffres + "/" + code client + "/" + suffixe (-G, -A, -AV, -P).
 * Un solde reprend le numéro de son avance, suffixe -S, sans compteur.
 *
 * Écritures : une à la fois sur ce serveur (file d'attente). Chaque étape qui
 * échoue défait les précédentes (lib/formsolution-data.ts : updateRows remet
 * les lignes touchées dans leur état d'origine).
 */
import {
  DataUpstreamError,
  InvalidRows,
  RewriteError,
  deleteWhere,
  insertRows,
  readAllRows,
  restoreRows,
  runQuery,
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
import { TARGET_HOST } from "./formsolution";
import { errorJson, writeFailedJson } from "./http";

export const FACTURES_TABLE = "jtrucks_factures_emises";
export const LIGNES_TABLE = "jtrucks_facture";
const CAISSE_TABLE = "jtrucks_caisse";
const UNITES_TABLE = "jtrucks_unites";
const CLIENT_TABLES = ["jtrucks_clients", "clients", "liste_clients_gm"];
const BANQUE_TABLES = ["jtrucks_banques", "banques", "gm_db_coordonnes_bancaires"];
const VERIF_PIECE_QUERY = "jtrucks_verification_piece";
const CLIENTS_DIVERS = "Clients Divers";
const CODE_DIVERS = "DIV";

/**
 * Ligne de compteur des clients divers : « Clients Divers » de code DIV,
 * sinon le nom seul, sinon le code seul s'il est unique (sur gm, PACIFIQUE
 * porte aussi le code DIV le 31/12/2026).
 */
function diversRow(rows: Row[]): Row | undefined {
  const isNom = (r: Row) => str(r.nom).toLowerCase() === CLIENTS_DIVERS.toLowerCase();
  const isCode = (r: Row) => str(r.code).toUpperCase() === CODE_DIVERS;
  const parCode = rows.filter(isCode);
  return rows.find((r) => isNom(r) && isCode(r)) || rows.find(isNom) || (parCode.length === 1 ? parCode[0] : undefined);
}

export const TVA_RATE = 0.1925;
export const FACTURE_TYPES = ["Globale", "Avance", "Solde", "Avoir", "Proforma"] as const;
export type FactureType = (typeof FACTURE_TYPES)[number];
const SUFFIX: Record<FactureType, string> = { Globale: "-G", Avance: "-A", Solde: "-S", Avoir: "-AV", Proforma: "-P" };
const COUNTER: Record<Exclude<FactureType, "Solde">, string> = {
  Globale: "compteur_facture_globale",
  Avance: "compteur_facture_avance",
  Avoir: "compteur_facture_avoir",
  Proforma: "compteur_facture_proforma",
};
/** Types dont les lignes viennent de jtrucks_facture et y sont marquées. */
export const FROM_TABLE: FactureType[] = ["Globale", "Avance"];
/** Types dont les lignes sont saisies à la main. */
const MANUAL: FactureType[] = ["Avoir", "Proforma"];

export const STATUT_BROUILLON = "BROUILLON";
export const STATUT_EMISE = "EMISE";
/** Facture émise puis rejetée par le client (suivi) : ses lignes sont libérées. */
export const STATUT_REJETEE = "REJETEE";
/** Émise (même rejetée ensuite) : la référence existe et ne se réutilise pas. */
export const isEmise = (statut: string) => statut === STATUT_EMISE || statut === STATUT_REJETEE;
const DRAFT_PREFIX = "BROUILLON-";
const CONTENU_MAX = 20000;
const MAX_LIGNES = 300;

/* ───────── Erreurs ───────── */

export class InvalidFacture extends Error {}
export class FactureNotFound extends Error {}
export class FactureConflict extends Error {}
export class NotAuthor extends Error {}

export function factureFailure(err: unknown): Response {
  if (err instanceof InvalidFacture || err instanceof InvalidRows) return errorJson("bad_request", err.message, 400);
  if (err instanceof NotAuthor) return errorJson("forbidden", err.message, 403);
  if (err instanceof FactureNotFound) return errorJson("not_found", err.message, 404);
  if (err instanceof FactureConflict) return errorJson("conflict", err.message, 409);
  if (err instanceof RewriteError) return writeFailedJson(err.message, err.restored);
  if (err instanceof DataUpstreamError) return errorJson("upstream", err.message, err.status);
  console.error("[factures]", err);
  return errorJson("server_error", err instanceof Error ? err.message : "", 500);
}

/* ───────── File d'attente des écritures ───────── */

let queue: Promise<unknown> = Promise.resolve();
/** Une écriture à la fois (factures, lignes, compteurs, suivi). */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/* ───────── Valeurs ───────── */

export const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Jour civil à Douala (UTC+1) : « AAAA-MM-JJ ». */
export function doualaDay(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Douala", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/* ───────── Modèle ───────── */

export type RemiseMode = "aucune" | "pourcent" | "valeur";

/** Colonnes de jtrucks_facture recopiées dans la facture (lecture seule). */
export const SOURCE_FIELDS = [
  "source",
  "reference_source",
  "numero_commande",
  "numero_bon_commande",
  "date_chargement",
  "lieu_chargement",
  "date_livraison",
  "lieu_livraison",
  "marchandise",
  "references_colis",
  "immatriculation",
  "numero_bordereau_livraison",
  "logisticien",
  "commercial",
  "client_final",
  "poids",
] as const;

export type Ligne = {
  /** Ligne de jtrucks_facture, ou null pour une ligne saisie. */
  identifiant: string | null;
  description: string;
  unite: string;
  prix_unitaire: number;
  quantite: number;
  remise_mode: RemiseMode;
  remise: number;
  tva: boolean;
  /** Champs repris de jtrucks_facture. */
  infos: Partial<Record<(typeof SOURCE_FIELDS)[number], string | number>>;
  /** État de la ligne dans jtrucks_facture avant sa réservation (pour la libérer). */
  avant?: { numero_facture: string | null; facturee: boolean | null; tva_ligne: boolean | null };
};

export type ClientInfo = {
  nom: string;
  /** Nom imprimé sur le PDF à la place de `nom` (vide : `nom`). */
  nom_affiche?: string;
  code: string;
  niu: string;
  rc: string;
  ville: string;
  bp: string;
  telephone: string;
  email: string;
  adresse: string;
  /** Client divers : absent de la table clients (numéroté sur « Clients Divers »). */
  prospect: boolean;
};

export type Infos = {
  intitule: string;
  marquage: string;
  bc_client: string;
  dossier_client: string;
  client_final: string;
  numero_commande: string;
  date_commande: string;
  date_depart: string;
  date_livraison: string;
  delai_paiement: number;
  mode_paiement: string;
  banque: string;
  rib: string;
  monnaie: string;
};

export type Avance = {
  mode: "pourcent" | "valeur";
  valeur: number;
  /** Le client a déjà versé l'avance. */
  versee: boolean;
  /** caisse = versement en caisse Groupe Magnong (pièce contrôlée), autre = hors caisse. */
  justificatif: "caisse" | "autre";
  piece_caisse: string;
};

export type Perso = {
  entete: Record<string, boolean>;
  totaux: Record<string, boolean>;
  /** Mentions du pied de page (numéro de page…) ; absent sur les anciennes factures : tout est imprimé. */
  pied?: Record<string, boolean>;
  colonnes: string[];
  affichage: "lignes" | "une_ligne";
  description_globale: string;
};

export type Contenu = {
  client: ClientInfo;
  lignes: Ligne[];
  infos: Infos;
  avance: Avance | null;
  solde: { avance_id: number; avance_reference: string; avance_montant: number } | null;
  avoir: { facture_initiale: string; motif: string } | null;
  perso: Perso;
  emission: { sequence: number; numero: string; date: string } | null;
  /** Facture ajustée : reprise d'une facture rejetée, émise sous son numéro avec un marquage. */
  reprise?: { facture_id: number; reference: string } | null;
};

export type Totaux = {
  brut_ht: number;
  remise: number;
  net_ht: number;
  tva: number;
  ttc: number;
  poids: number;
  avance: number | null;
  solde: number | null;
  net_a_payer: number;
};

export type ApiFacture = {
  id: number;
  reference: string;
  type: FactureType;
  statut: string;
  client: string;
  codeClient: string;
  factureLiee: string;
  totaux: Totaux;
  dateEcheance: string;
  createdBy: string;
  createdAt: string | null;
  emittedBy: string;
  emittedAt: string | null;
  contenu: Contenu;
};

/* ───────── Calculs (mêmes formules que le module et que l'écran) ───────── */

export function montantsLigne(l: Ligne) {
  const ht = round2(l.prix_unitaire * l.quantite);
  const remise = l.remise_mode === "pourcent" ? round2((ht * l.remise) / 100) : l.remise_mode === "valeur" ? round2(l.remise) : 0;
  const net = round2(ht - remise);
  const tva = l.tva ? round2(net * TVA_RATE) : 0;
  return { ht, remise, net, tva, ttc: round2(net + tva) };
}

export function computeTotaux(type: FactureType, c: Pick<Contenu, "lignes" | "avance" | "solde">): Totaux {
  let brut = 0;
  let remise = 0;
  let net = 0;
  let tva = 0;
  let poids = 0;
  for (const l of c.lignes) {
    const m = montantsLigne(l);
    brut += m.ht;
    remise += m.remise;
    net += m.net;
    tva += m.tva;
    poids += num(l.infos.poids) ?? 0;
  }
  const ttc = round2(net + tva);
  let avance: number | null = null;
  let solde: number | null = null;
  let aPayer = ttc;
  if (type === "Avance" && c.avance) {
    avance = round2(c.avance.mode === "pourcent" ? (ttc * c.avance.valeur) / 100 : c.avance.valeur);
    solde = round2(ttc - avance);
    aPayer = avance;
  } else if (type === "Solde" && c.solde) {
    avance = c.solde.avance_montant;
    solde = round2(ttc - avance);
    aPayer = solde;
  }
  return { brut_ht: round2(brut), remise: round2(remise), net_ht: round2(net), tva: round2(tva), ttc, poids: round2(poids), avance, solde, net_a_payer: aPayer };
}

/* ───────── Stockage du contenu (compact : 20 000 caractères au plus) ───────── */

const LIGNE_KEYS = ["identifiant", "description", "unite", "prix_unitaire", "quantite", "remise_mode", "remise", "tva", "infos", "avant"] as const;

function packContenu(c: Contenu): string {
  const lignes = c.lignes.map((l) => LIGNE_KEYS.map((k) => {
    if (k === "infos") {
      const o: Record<string, string | number> = {};
      for (const [f, v] of Object.entries(l.infos)) if (v !== "" && v !== null && v !== undefined) o[f] = v;
      return o;
    }
    return l[k] ?? null;
  }));
  return JSON.stringify({ v: 1, ...c, lignes: { k: LIGNE_KEYS, r: lignes } });
}

function unpackContenu(text: string): Contenu {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const pack = raw.lignes as { k: string[]; r: unknown[][] } | undefined;
  const lignes = pack && Array.isArray(pack.r) ? pack.r.map((vals) => Object.fromEntries(pack.k.map((k, i) => [k, vals[i]])) as unknown as Ligne) : [];
  lignes.forEach((l) => {
    l.infos = l.infos || {};
    if (!l.avant) delete l.avant;
  });
  return { ...(raw as unknown as Contenu), lignes };
}

/* ───────── Tables de référence (détectées une fois par portail) ───────── */

type Referentiel = { clientTable: string; clientKey: string[]; banqueTable: string | null };
const detected = new Map<string, Referentiel>();

async function fieldsOrNull(s: DataSession, table: string): Promise<Field[] | null> {
  try {
    return await tableFields(s, table);
  } catch (err) {
    if (err instanceof DataUpstreamError && (err.status === 401 || err.status === 403)) throw err;
    return null;
  }
}

async function referentiel(s: DataSession): Promise<Referentiel> {
  const hit = detected.get(TARGET_HOST);
  if (hit) return hit;
  let clientTable = "";
  let clientKey: string[] = [];
  for (const t of CLIENT_TABLES) {
    const f = await fieldsOrNull(s, t);
    if (f && f.some((x) => x.name === COUNTER.Globale) && f.some((x) => x.name === "nom")) {
      clientTable = t;
      clientKey = f.some((x) => x.primaryKey) ? f.filter((x) => x.primaryKey).map((x) => x.name) : ["nom"];
      break;
    }
  }
  if (!clientTable) throw new DataUpstreamError(`Aucune table clients avec compteurs de factures (${CLIENT_TABLES.join(", ")}) sur ${TARGET_HOST}.`, 502);
  let banqueTable: string | null = null;
  for (const t of BANQUE_TABLES) {
    const f = await fieldsOrNull(s, t);
    if (f && f.some((x) => x.name === "banque") && f.some((x) => x.name === "rib")) {
      banqueTable = t;
      break;
    }
  }
  const ref = { clientTable, clientKey, banqueTable };
  detected.set(TARGET_HOST, ref);
  return ref;
}

function clientOf(r: Row, prospect = false): ClientInfo {
  return {
    nom: str(r.nom),
    code: str(r.code),
    niu: str(r.niu),
    rc: str(r.rc),
    ville: str(r.ville),
    bp: str(r.bp),
    telephone: str(r.telephone),
    email: str(r.email),
    adresse: str(r.adresse),
    prospect,
  };
}

export type Referentiels = {
  clients: (ClientInfo & { modePaiement: string })[];
  banques: { banque: string; rib: string }[];
  unites: string[];
  tables: { clients: string; banques: string | null };
};

export async function lireReferentiels(s: DataSession): Promise<Referentiels> {
  const ref = await referentiel(s);
  const [clients, banques, unites] = await Promise.all([
    readAllRows(s, ref.clientTable),
    ref.banqueTable ? readAllRows(s, ref.banqueTable) : Promise.resolve({ columns: [], rows: [] as Row[] }),
    readAllRows(s, UNITES_TABLE).catch(() => ({ columns: [], rows: [] as Row[] })),
  ]);
  return {
    clients: clients.rows
      .filter((r) => str(r.nom))
      .map((r) => ({ ...clientOf(r), modePaiement: str(r.mode_paiement) }))
      .sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
    banques: banques.rows.filter((r) => str(r.banque)).map((r) => ({ banque: str(r.banque), rib: str(r.rib) })),
    unites: unites.rows.map((r) => str(r.unite)).filter(Boolean),
    tables: { clients: ref.clientTable, banques: ref.banqueTable },
  };
}

/* ───────── Lignes à facturer ───────── */

export type Nature = "transport" | "charge";
export type LigneTable = Record<string, string | number | boolean | null> & {
  identifiant: string;
  libre: boolean;
  reservePar: string;
  numero_facture: string;
  nature: Nature;
  /** Ligne libre qu'on ne peut plus facturer : facture (ou brouillon) de la commande ou d'un de ses voyages. */
  bloqueePar: string;
};

export const isLibre = (r: Row) => r.facturee !== true && !str(r.numero_facture);
export const draftTag = (id: number) => `${DRAFT_PREFIX}${id}`;

/** Charge d'un voyage (identifiant en « -DECARG<n> ») ou transport (commande, voyage). */
export const natureOf = (r: Row): Nature => (/-DECARG\d*$/i.test(str(r.identifiant)) ? "charge" : "transport");
const sourceOf = (r: Row): "Commande" | "Voyage" | "" => {
  const s = str(r.source).toLowerCase();
  return s === "commande" ? "Commande" : s === "voyage" ? "Voyage" : "";
};

/** Référence lisible d'une réservation : « brouillon n° 12 » ou la référence de la facture. */
function reservationLabel(r: Row): string {
  const n = str(r.numero_facture);
  if (n.startsWith(DRAFT_PREFIX)) return `brouillon n° ${n.slice(DRAFT_PREFIX.length)}`;
  return n || "facture établie hors du Monitor";
}

/**
 * Lignes de transport libres bloquées : le transport d'une commande et celui
 * de ses voyages s'excluent. Une ligne libre est bloquée dès qu'une ligne de
 * transport de l'autre source, même numero_commande, est facturée ou
 * réservée — sauf par le brouillon `ignoreTag` (celui qu'on modifie : l'écran
 * gère lui-même ce qui est coché). Renvoie identifiant → explication.
 */
export function lignesBloquees(rows: Row[], ignoreTag: string | null = null): Map<string, string> {
  const taken = new Map<string, Map<string, string>>(); // commande → source → réservation
  for (const r of rows) {
    const cmd = str(r.numero_commande);
    const src = sourceOf(r);
    if (!cmd || !src || natureOf(r) !== "transport" || isLibre(r)) continue;
    if (ignoreTag && str(r.numero_facture) === ignoreTag) continue;
    let bySrc = taken.get(cmd);
    if (!bySrc) taken.set(cmd, (bySrc = new Map()));
    if (!bySrc.has(src)) bySrc.set(src, reservationLabel(r));
  }
  const out = new Map<string, string>();
  for (const r of rows) {
    const cmd = str(r.numero_commande);
    const src = sourceOf(r);
    if (!cmd || !src || natureOf(r) !== "transport" || !isLibre(r)) continue;
    const other = src === "Commande" ? "Voyage" : "Commande";
    const by = taken.get(cmd)?.get(other);
    if (by) out.set(str(r.identifiant), other === "Commande" ? `Commande ${cmd} déjà facturée (${by})` : `Un voyage de la commande ${cmd} est déjà facturé (${by})`);
  }
  return out;
}

function matchesClient(r: Row, client: { nom: string; code: string }): boolean {
  return str(r.client) === client.nom || (!!client.code && str(r.code_client) === client.code);
}

/** Lignes de jtrucks_facture d'un client : libres, ou réservées par le brouillon `factureId`. */
export async function lignesClient(s: DataSession, client: { nom: string; code: string }, factureId: number | null): Promise<LigneTable[]> {
  const table = await readAllRows(s, LIGNES_TABLE);
  const mine = factureId === null ? null : draftTag(factureId);
  const bloquees = lignesBloquees(table.rows, mine);
  return table.rows
    .filter((r) => matchesClient(r, client) && (isLibre(r) || (mine !== null && str(r.numero_facture) === mine)))
    .map((r): LigneTable => ({
      ...(r as Record<string, string | number | boolean | null>),
      identifiant: str(r.identifiant),
      libre: isLibre(r),
      reservePar: isLibre(r) ? "" : str(r.numero_facture),
      numero_facture: str(r.numero_facture),
      nature: natureOf(r),
      bloqueePar: bloquees.get(str(r.identifiant)) || "",
    }))
    .sort((a, b) => String(a["date_chargement"] ?? "").localeCompare(String(b["date_chargement"] ?? "")) || a.identifiant.localeCompare(b.identifiant));
}

export type ResumeClient = { cle: string; nom: string; code: string; connu: boolean; lignes: number; bloquees: number; montant_ht: number; du: string; au: string };
/** Ligne libre telle que lue, avec la clé de son groupe (`_groupe` = ResumeClient.cle) : sert à la recherche sur tous les champs. */
export type LigneLibre = Record<string, string | number | boolean | null> & { _groupe: string };

/**
 * Lignes libres de jtrucks_facture regroupées par client de la table clients
 * (par nom, sinon par code : comme lignesClient). Les lignes dont le client
 * n'est pas dans la table forment des groupes `connu: false` : elles se
 * facturent comme client divers. Les lignes bloquées (commande ⇄ voyages)
 * ne sont que comptées (`bloquees`).
 */
export async function resumeLignes(s: DataSession): Promise<{ groupes: ResumeClient[]; lignes: LigneLibre[] }> {
  const ref = await referentiel(s);
  const [table, clients] = await Promise.all([readAllRows(s, LIGNES_TABLE), readAllRows(s, ref.clientTable)]);
  const byNom = new Map<string, { nom: string; code: string }>();
  const byCode = new Map<string, { nom: string; code: string }>();
  for (const r of clients.rows) {
    const c = { nom: str(r.nom), code: str(r.code) };
    if (!c.nom) continue;
    if (!byNom.has(c.nom)) byNom.set(c.nom, c);
    if (c.code && !byCode.has(c.code)) byCode.set(c.code, c);
  }
  const groups = new Map<string, ResumeClient>();
  const lignes: LigneLibre[] = [];
  const bloquees = lignesBloquees(table.rows);
  for (const r of table.rows) {
    if (!isLibre(r)) continue;
    const c = byNom.get(str(r.client)) || byCode.get(str(r.code_client));
    const key = c ? `1|${c.nom}` : `0|${str(r.client)}|${str(r.code_client)}`;
    let g = groups.get(key);
    if (!g) {
      g = { cle: key, nom: c ? c.nom : str(r.client) || "(sans client)", code: c ? c.code : str(r.code_client), connu: !!c, lignes: 0, bloquees: 0, montant_ht: 0, du: "", au: "" };
      groups.set(key, g);
    }
    if (bloquees.has(str(r.identifiant))) {
      g.bloquees++;
      continue;
    }
    g.lignes++;
    lignes.push({ ...(r as Record<string, string | number | boolean | null>), _groupe: key });
    g.montant_ht += (num(r.prix_unitaire) ?? 0) * (num(r.quantite) ?? 0);
    const d = str(r.date_chargement).slice(0, 10);
    if (d && (!g.du || d < g.du)) g.du = d;
    if (d && (!g.au || d > g.au)) g.au = d;
  }
  const groupes = [...groups.values()]
    .filter((g) => g.lignes > 0)
    .map((g) => ({ ...g, montant_ht: Math.round(g.montant_ht * 100) / 100 }))
    .sort((a, b) => Number(b.connu) - Number(a.connu) || b.lignes - a.lignes || a.nom.localeCompare(b.nom, "fr"));
  return { groupes, lignes };
}

/* ───────── Lecture des factures ───────── */

export function toApi(row: Row): ApiFacture | null {
  let contenu: Contenu;
  try {
    contenu = unpackContenu(str(row.contenu));
  } catch {
    console.warn(`[factures] facture ${String(row.id)} ignorée : contenu illisible`);
    return null;
  }
  const type = str(row.type) as FactureType;
  if (!FACTURE_TYPES.includes(type)) return null;
  return {
    id: Number(row.id),
    reference: str(row.reference),
    type,
    statut: str(row.statut),
    client: str(row.client),
    codeClient: str(row.code_client),
    factureLiee: str(row.facture_liee),
    totaux: computeTotaux(type, contenu),
    dateEcheance: str(row.date_echeance).slice(0, 10),
    createdBy: str(row.created_by),
    createdAt: isoOfDateTime(row.created_at),
    emittedBy: str(row.emitted_by),
    emittedAt: isoOfDateTime(row.emitted_at),
    contenu,
  };
}

export async function readFactures(s: DataSession) {
  return readAllRows(s, FACTURES_TABLE);
}

export async function listFactures(s: DataSession): Promise<ApiFacture[]> {
  const t = await readFactures(s);
  return t.rows
    .map(toApi)
    .filter((f): f is ApiFacture => f !== null)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "") || b.id - a.id);
}

/* ───────── Contrôle du corps envoyé par l'écran ───────── */

export type FactureInput = {
  type: FactureType;
  client: { nom: string; prospect: boolean } & Partial<ClientInfo>;
  /**
   * Lignes de jtrucks_facture (identifiant) et lignes saisies (identifiant null) ; poids saisi ou null.
   * `infos` : informations saisies d'une ligne ajoutée (celles d'une ligne de la table sont relues).
   */
  lignes: (Omit<Ligne, "infos" | "avant"> & { poids: number | null; infos: Ligne["infos"] })[];
  infos: Infos;
  avance: Avance | null;
  soldeDe: number | null;
  avoir: { facture_initiale: string; motif: string } | null;
  perso: Perso;
  /** Id de la facture rejetée reprise par ce brouillon (création seulement). */
  reprise: number | null;
};

/** Informations saisissables d'une ligne ajoutée (toutes celles de jtrucks_facture sauf le poids, saisi à part). */
export const INFOS_SAISIES = SOURCE_FIELDS.filter((f) => f !== "poids");
const INFOS_DATES = new Set<string>(["date_chargement", "date_livraison"]);

function text(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" && typeof v !== "number") throw new InvalidFacture(`${what} : texte attendu`);
  const s = String(v).trim();
  if (s.length > max) throw new InvalidFacture(`${what} : ${max} caractères au plus`);
  return s;
}
function amount(v: unknown, what: string, { min = 0, max = 1e12 } = {}): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new InvalidFacture(`${what} : nombre attendu`);
  return v;
}
function day(v: unknown, what: string): string {
  const s = text(v, 10, what);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new InvalidFacture(`${what} : date AAAA-MM-JJ attendue`);
  return s;
}
function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function bools(v: unknown): Record<string, boolean> {
  const o: Record<string, boolean> = {};
  for (const [k, x] of Object.entries(obj(v)).slice(0, 60)) if (/^[a-z_]{1,40}$/.test(k)) o[k] = x === true;
  return o;
}

export function parseFactureInput(body: unknown): FactureInput {
  const b = obj(body);
  const type = b.type as FactureType;
  if (!FACTURE_TYPES.includes(type)) throw new InvalidFacture("type de facture inconnu");
  const c = obj(b.client);
  const client = {
    nom: text(c.nom, 100, "Client"),
    nom_affiche: text(c.nom_affiche, 150, "Nom du client sur la facture"),
    prospect: type !== "Solde" && c.prospect === true,
    niu: text(c.niu, 50, "NIU du client"),
    rc: text(c.rc, 50, "RCCM du client"),
    ville: text(c.ville, 100, "Ville du client"),
    bp: text(c.bp, 50, "BP du client"),
    telephone: text(c.telephone, 50, "Téléphone du client"),
    email: text(c.email, 100, "E-mail du client"),
    adresse: text(c.adresse, 200, "Adresse du client"),
  };
  if (type !== "Solde" && !client.nom) throw new InvalidFacture("Choisissez le client.");

  const rawLignes = Array.isArray(b.lignes) ? b.lignes : [];
  if (rawLignes.length > MAX_LIGNES) throw new InvalidFacture(`${MAX_LIGNES} lignes au plus`);
  const seen = new Set<string>();
  const lignes = type === "Solde" ? [] : rawLignes.map((raw, i) => {
    const l = obj(raw);
    const what = `Ligne ${i + 1}`;
    // Globale, Avance : lignes à facturer (identifiant) et lignes saisies dans la facture.
    const identifiant = MANUAL.includes(type) ? null : text(l.identifiant, 50, `${what} : identifiant`) || null;
    if (identifiant) {
      if (seen.has(identifiant)) throw new InvalidFacture(`${what} : ligne ${identifiant} en double`);
      seen.add(identifiant);
    }
    const remise_mode = (["aucune", "pourcent", "valeur"] as const).includes(l.remise_mode as RemiseMode) ? (l.remise_mode as RemiseMode) : "aucune";
    const remise = remise_mode === "aucune" ? 0 : amount(l.remise, `${what} : remise`, { max: remise_mode === "pourcent" ? 100 : 1e12 });
    const ligne = {
      identifiant,
      description: text(l.description, 500, `${what} : description`),
      unite: text(l.unite, 30, `${what} : unité`),
      prix_unitaire: amount(l.prix_unitaire, `${what} : prix unitaire`),
      quantite: amount(l.quantite, `${what} : quantité`),
      remise_mode,
      remise,
      tva: l.tva === true,
      poids: l.poids === undefined || l.poids === null || l.poids === "" ? null : amount(l.poids, `${what} : poids`),
      infos: {} as Ligne["infos"],
    };
    if (!identifiant) {
      const src = obj(l.infos);
      for (const f of INFOS_SAISIES) {
        const v = INFOS_DATES.has(f) ? day(src[f], `${what} : ${f.replace(/_/g, " ")}`) : text(src[f], 200, `${what} : ${f.replace(/_/g, " ")}`);
        if (v) ligne.infos[f] = v;
      }
    }
    if (!ligne.description) throw new InvalidFacture(`${what} : description obligatoire`);
    if (remise_mode === "valeur" && remise > ligne.prix_unitaire * ligne.quantite) throw new InvalidFacture(`${what} : la remise dépasse le montant`);
    return ligne;
  });

  const i = obj(b.infos);
  const delai = i.delai_paiement === undefined || i.delai_paiement === null || i.delai_paiement === "" ? 0 : amount(i.delai_paiement, "Délai de paiement", { max: 3650 });
  const infos: Infos = {
    intitule: text(i.intitule, 300, "Intitulé"),
    marquage: text(i.marquage, 3, "Marquage"),
    bc_client: text(i.bc_client, 50, "Bon de commande client"),
    dossier_client: text(i.dossier_client, 50, "Dossier client"),
    client_final: text(i.client_final, 100, "Client final"),
    numero_commande: text(i.numero_commande, 50, "Numéro de commande"),
    date_commande: day(i.date_commande, "Date de commande"),
    date_depart: day(i.date_depart, "Date de départ"),
    date_livraison: day(i.date_livraison, "Date de livraison"),
    delai_paiement: Math.round(delai),
    mode_paiement: text(i.mode_paiement, 30, "Mode de paiement"),
    banque: text(i.banque, 100, "Banque"),
    rib: text(i.rib, 100, "RIB"),
    monnaie: text(i.monnaie, 10, "Monnaie") || "FCFA",
  };
  if (infos.marquage && !/^[A-Za-z0-9]+$/.test(infos.marquage)) throw new InvalidFacture("Marquage : lettres et chiffres seulement");

  let avance: Avance | null = null;
  if (type === "Avance") {
    const a = obj(b.avance);
    const mode = a.mode === "valeur" ? "valeur" : "pourcent";
    avance = {
      mode,
      valeur: amount(a.valeur, mode === "pourcent" ? "Pourcentage d'avance" : "Montant de l'avance", { max: mode === "pourcent" ? 100 : 1e12 }),
      versee: a.versee === true,
      justificatif: a.justificatif === "autre" ? "autre" : "caisse",
      piece_caisse: text(a.piece_caisse, 50, "Numéro de pièce de caisse"),
    };
    if (avance.valeur <= 0) throw new InvalidFacture("Le montant de l'avance doit être positif.");
  }
  let soldeDe: number | null = null;
  if (type === "Solde") {
    if (typeof b.soldeDe !== "number" || !Number.isInteger(b.soldeDe)) throw new InvalidFacture("Choisissez la facture d'avance à solder.");
    soldeDe = b.soldeDe;
  }
  let avoir: FactureInput["avoir"] = null;
  if (type === "Avoir") {
    const a = obj(b.avoir);
    avoir = { facture_initiale: text(a.facture_initiale, 30, "Facture initiale"), motif: text(a.motif, 1000, "Motif de l'avoir") };
  }

  const p = obj(b.perso);
  const perso: Perso = {
    entete: bools(p.entete),
    totaux: bools(p.totaux),
    colonnes: (Array.isArray(p.colonnes) ? p.colonnes : []).filter((x): x is string => typeof x === "string" && /^[a-z_]{1,40}$/.test(x)).slice(0, 30),
    affichage: p.affichage === "une_ligne" ? "une_ligne" : "lignes",
    description_globale: text(p.description_globale, 1000, "Description globale"),
    pied: bools(p.pied),
  };
  const reprise = typeof b.reprise === "number" && Number.isInteger(b.reprise) && b.reprise > 0 ? b.reprise : null;
  return { type, client, lignes, infos, avance, soldeDe, avoir, perso, reprise };
}

/* ───────── Construction d'une facture (brouillon) ───────── */

type Ctx = { s: DataSession; login: string };

function clientFromInput(input: FactureInput, row: Row | null): ClientInfo {
  // Les coordonnées saisies complètent ou remplacent celles de la table, comme
  // « Souhaitez-vous compléter les informations du client » dans le module.
  const base = row ? clientOf(row) : clientOf({ nom: input.client.nom }, true);
  const c = input.client;
  return {
    ...base,
    nom_affiche: c.nom_affiche || "",
    niu: c.niu || base.niu,
    rc: c.rc || base.rc,
    ville: c.ville || base.ville,
    bp: c.bp || base.bp,
    telephone: c.telephone || base.telephone,
    email: c.email || base.email,
    adresse: c.adresse || base.adresse,
    prospect: !row,
  };
}

async function findClient(s: DataSession, nom: string): Promise<Row | null> {
  const ref = await referentiel(s);
  const t = await readAllRows(s, ref.clientTable);
  return t.rows.find((r) => str(r.nom) === nom) ?? null;
}

function ligneFromTable(input: FactureInput["lignes"][number], r: Row): Ligne {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { poids, infos: _saisies, ...rest } = input;
  const infos: Ligne["infos"] = {};
  for (const f of SOURCE_FIELDS) {
    const v = r[f];
    if (v !== null && v !== undefined && v !== "") infos[f] = typeof v === "number" ? v : String(v);
  }
  // Poids modifié dans la facture : il remplace celui de la ligne (pour la facture seule).
  if (poids !== null) infos.poids = poids;
  return {
    ...rest,
    infos,
    avant: { numero_facture: r.numero_facture === null ? null : str(r.numero_facture), facturee: r.facturee === null ? null : r.facturee === true, tva_ligne: r.tva_ligne === null ? null : r.tva_ligne === true },
  };
}

/**
 * Contenu d'un brouillon à partir de ce que l'écran envoie, avec les lignes
 * de jtrucks_facture relues (champs repris, état d'origine).
 */
async function buildContenu(ctx: Ctx, input: FactureInput, factures: ApiFacture[], draftId: number, previous: ApiFacture | null) {
  const { s } = ctx;
  let client: ClientInfo;
  let lignes: Ligne[] = [];
  let solde: Contenu["solde"] = null;
  let tableRows: Row[] = [];

  if (input.type === "Solde") {
    const av = factures.find((f) => f.id === input.soldeDe);
    if (!av || av.type !== "Avance" || av.statut !== STATUT_EMISE) throw new InvalidFacture("La facture à solder doit être une avance émise.");
    // Un solde rejeté ne compte plus : l'avance peut être soldée de nouveau.
    const other = factures.find((f) => f.type === "Solde" && f.statut !== STATUT_REJETEE && f.contenu.solde?.avance_id === av.id && f.id !== draftId);
    if (other) throw new FactureConflict(`L'avance ${av.reference} a déjà un solde (${other.reference || `brouillon n° ${other.id}`}).`);
    client = av.contenu.client;
    lignes = av.contenu.lignes.map((l) => ({ ...l, avant: undefined }));
    solde = { avance_id: av.id, avance_reference: av.reference, avance_montant: av.totaux.avance ?? 0 };
  } else {
    // Client de la table, sinon client divers (case cochée à l'écran).
    const row = await findClient(s, input.client.nom);
    if (!row && !input.client.prospect) throw new InvalidFacture(`Client inconnu : ${input.client.nom}. Facturez-le comme client divers.`);
    client = clientFromInput(input, row);
    if (!input.lignes.length) throw new InvalidFacture(FROM_TABLE.includes(input.type) ? "Choisissez au moins une ligne à facturer." : "Saisissez au moins une ligne.");
    const saisie = (l: FactureInput["lignes"][number]): Ligne => {
      const { poids, infos, ...rest } = l;
      return { ...rest, identifiant: null, infos: poids !== null ? { ...infos, poids } : { ...infos } };
    };
    if (FROM_TABLE.includes(input.type) && input.lignes.some((l) => l.identifiant)) {
      tableRows = (await readAllRows(s, LIGNES_TABLE)).rows;
      const byId = new Map(tableRows.map((r) => [str(r.identifiant), r]));
      const prevById = new Map((previous?.contenu.lignes || []).filter((l) => l.identifiant).map((l) => [l.identifiant as string, l]));
      const bloquees = lignesBloquees(tableRows, draftTag(draftId));
      const transport = new Map<string, Set<string>>(); // commande → sources cochées
      lignes = input.lignes.map((l) => {
        if (!l.identifiant) return saisie(l);
        const r = byId.get(l.identifiant);
        if (!r) throw new InvalidFacture(`La ligne ${l.identifiant} n'existe plus parmi les lignes à facturer.`);
        if (!matchesClient(r, client)) throw new InvalidFacture(`La ligne ${l.identifiant} n'est pas au client ${client.nom}.`);
        const mine = str(r.numero_facture) === draftTag(draftId);
        if (!mine && !isLibre(r)) throw new FactureConflict(`La ligne ${l.identifiant} est déjà facturée ou réservée (${reservationLabel(r)}).`);
        const bloquee = bloquees.get(l.identifiant);
        if (bloquee) throw new FactureConflict(`La ligne ${l.identifiant} ne peut plus être facturée : ${bloquee}.`);
        const cmd = str(r.numero_commande);
        if (cmd && sourceOf(r) && natureOf(r) === "transport") {
          if (!transport.has(cmd)) transport.set(cmd, new Set());
          transport.get(cmd)!.add(sourceOf(r));
        }
        const built = ligneFromTable(l, r);
        // Déjà réservée par ce brouillon : garder l'état d'avant la réservation.
        if (mine && prevById.get(l.identifiant)?.avant) built.avant = prevById.get(l.identifiant)!.avant;
        return built;
      });
      for (const [cmd, sources] of transport) {
        if (sources.size > 1) throw new InvalidFacture(`Commande ${cmd} : facturez soit le transport de la commande, soit celui de ses voyages, pas les deux.`);
      }
    } else {
      lignes = input.lignes.map(saisie);
    }
  }

  let avoir = input.avoir;
  if (input.type === "Avoir") {
    if (!avoir?.facture_initiale) throw new InvalidFacture("Indiquez la référence de la facture initiale.");
    if (!avoir.motif) throw new InvalidFacture("Indiquez le motif de l'avoir.");
  } else avoir = null;

  // Reprise d'une facture rejetée : fixée à la création du brouillon.
  const repriseId = previous ? previous.contenu.reprise?.facture_id ?? null : input.reprise;
  let reprise: Contenu["reprise"] = null;
  if (repriseId) {
    const orig = factures.find((f) => f.id === repriseId);
    if (!orig || orig.statut !== STATUT_REJETEE || !orig.contenu.emission) throw new InvalidFacture("Seule une facture émise puis rejetée par le client se reprend.");
    if (orig.type !== input.type) throw new InvalidFacture(`La facture ${orig.reference} est une facture ${orig.type} : la facture ajustée doit être du même type.`);
    if (orig.contenu.client.nom !== client.nom) throw new InvalidFacture(`La facture ${orig.reference} est au client ${orig.contenu.client.nom} : la facture ajustée doit être au même client.`);
    const autre = factures.find((f) => f.id !== draftId && f.statut !== STATUT_REJETEE && f.contenu.reprise?.facture_id === orig.id);
    if (autre) throw new FactureConflict(`La facture ${orig.reference} est déjà reprise (${autre.reference || `brouillon n° ${autre.id} de ${autre.createdBy}`}).`);
    reprise = { facture_id: orig.id, reference: orig.reference };
  }

  const contenu: Contenu = {
    client,
    lignes,
    infos: input.infos,
    avance: input.type === "Avance" ? input.avance : null,
    solde,
    avoir,
    perso: input.perso,
    emission: null,
    reprise,
  };
  const totaux = computeTotaux(input.type, contenu);
  if (input.type === "Avance" && totaux.avance !== null && totaux.avance > totaux.ttc) throw new InvalidFacture("L'avance dépasse le montant TTC.");
  return { contenu, totaux, tableRows };
}

function headerRow(id: number, type: FactureType, statut: string, contenu: Contenu, totaux: Totaux, extra: Partial<Row>): Row {
  const packed = packContenu(contenu);
  if (packed.length > CONTENU_MAX) {
    throw new InvalidFacture(`Facture trop longue (${packed.length} caractères sur ${CONTENU_MAX} enregistrables) : réduisez le nombre de lignes ou la longueur des descriptions.`);
  }
  return {
    id,
    reference: null,
    type,
    statut,
    client: contenu.client.nom,
    code_client: contenu.client.code || null,
    facture_liee: contenu.reprise?.reference || contenu.solde?.avance_reference || contenu.avoir?.facture_initiale || null,
    montant_brut_ht: totaux.brut_ht,
    montant_remise: totaux.remise,
    montant_net_ht: totaux.net_ht,
    montant_tva: totaux.tva,
    montant_ttc: totaux.ttc,
    montant_avance: totaux.avance,
    montant_solde: totaux.solde,
    date_echeance: null,
    created_by: null,
    created_at: null,
    emitted_by: null,
    emitted_at: null,
    contenu: packed,
    ...extra,
  };
}

/* ───────── Marquage des lignes de jtrucks_facture ───────── */

/**
 * Applique `marks` (identifiant → nouvel état) aux lignes de jtrucks_facture,
 * en vérifiant que chacune est toujours dans l'état attendu (`expect`).
 */
export async function markLignes(
  s: DataSession,
  rows: Row[],
  marks: Map<string, { numero_facture: string | null; facturee: boolean | null; tva_ligne?: boolean | null }>,
  expect: (r: Row) => boolean,
  meta: Record<string, unknown>,
) {
  if (!marks.size) return null;
  const fields = await tableFields(s, LIGNES_TABLE);
  const byId = new Map(rows.map((r) => [str(r.identifiant), r]));
  const before: Row[] = [];
  const after: Row[] = [];
  for (const [id, m] of marks) {
    const r = byId.get(id);
    if (!r) throw new FactureConflict(`La ligne ${id} n'existe plus parmi les lignes à facturer.`);
    if (!expect(r)) throw new FactureConflict(`La ligne ${id} a changé entre-temps (${str(r.numero_facture) || "libre"}). Actualisez.`);
    before.push(r);
    after.push({ ...r, numero_facture: m.numero_facture, facturee: m.facturee, ...(m.tva_ligne === undefined ? {} : { tva_ligne: m.tva_ligne }) });
  }
  return { fields, ...(await updateRows(s, LIGNES_TABLE, fields, before, after, meta)) };
}

export async function undoMarks(s: DataSession, done: { fields: Field[]; before: Row[] } | null) {
  if (!done) return true;
  return restoreRows(s, LIGNES_TABLE, done.fields, done.before);
}

/* ───────── Brouillons ───────── */

function nextId(rows: Row[]): number {
  return rows.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
}

async function getOwnDraft(s: DataSession, id: number, login: string) {
  const t = await readFactures(s);
  const row = t.rows.find((r) => Number(r.id) === id);
  if (!row) throw new FactureNotFound(`Facture ${id} introuvable.`);
  const f = toApi(row);
  if (!f) throw new FactureConflict(`Facture ${id} illisible.`);
  if (f.statut !== STATUT_BROUILLON) throw new FactureConflict(`La facture ${f.reference || id} est déjà émise : elle ne se modifie plus.`);
  if (f.createdBy !== login) throw new NotAuthor(`Seul l'auteur du brouillon (${f.createdBy}) peut le modifier, le supprimer ou l'émettre.`);
  return { row, facture: f, all: t.rows };
}

export function createDraft(s: DataSession, input: FactureInput, login: string): Promise<ApiFacture> {
  return exclusive(async () => {
    const ctx = { s, login };
    const t = await readFactures(s);
    const factures = t.rows.map(toApi).filter((f): f is ApiFacture => f !== null);
    const id = nextId(t.rows);
    const { contenu, totaux, tableRows } = await buildContenu(ctx, input, factures, id, null);
    const row = headerRow(id, input.type, STATUT_BROUILLON, contenu, totaux, { created_by: login, created_at: utcDateTime() });
    const fields = await tableFields(s, FACTURES_TABLE);
    validateRows(fields, [row]);
    const columns: Column[] = fields.map((f) => ({ name: f.name, type: f.type }));
    await insertRows(s, FACTURES_TABLE, columns, [row]);

    // Réservation des lignes ; en cas d'échec, le brouillon est retiré.
    if (FROM_TABLE.includes(input.type)) {
      const marks = new Map(contenu.lignes.filter((l) => l.identifiant).map((l) => [l.identifiant as string, { numero_facture: draftTag(id), facturee: true }]));
      try {
        await markLignes(s, tableRows, marks, isLibre, { kind: "facture-brouillon", id, by: login });
      } catch (err) {
        await deleteWhere(s, FACTURES_TABLE, { id }).catch((e) => console.error(`[factures] brouillon ${id} non retiré :`, e));
        throw err;
      }
    }
    return toApi(row)!;
  });
}

export function updateDraft(s: DataSession, id: number, input: FactureInput, login: string): Promise<ApiFacture> {
  return exclusive(async () => {
    const ctx = { s, login };
    const { row: oldRow, facture: old, all } = await getOwnDraft(s, id, login);
    if (old.type !== input.type) throw new InvalidFacture("Le type d'un brouillon ne change pas : supprimez-le et recommencez.");
    const factures = all.map(toApi).filter((f): f is ApiFacture => f !== null);
    const { contenu, totaux, tableRows } = await buildContenu(ctx, input, factures, id, old);
    const newRow = headerRow(id, input.type, STATUT_BROUILLON, contenu, totaux, { created_by: oldRow.created_by, created_at: oldRow.created_at });

    // Lignes ajoutées (à réserver) et retirées (à libérer).
    let marked: Awaited<ReturnType<typeof markLignes>> = null;
    if (FROM_TABLE.includes(input.type)) {
      const tag = draftTag(id);
      const now = new Set(contenu.lignes.filter((l) => l.identifiant).map((l) => l.identifiant as string));
      const marks = new Map<string, { numero_facture: string | null; facturee: boolean | null; tva_ligne?: boolean | null }>();
      for (const l of contenu.lignes) if (l.identifiant && !old.contenu.lignes.some((o) => o.identifiant === l.identifiant)) marks.set(l.identifiant, { numero_facture: tag, facturee: true });
      for (const o of old.contenu.lignes) {
        if (o.identifiant && !now.has(o.identifiant)) marks.set(o.identifiant, { numero_facture: o.avant?.numero_facture ?? null, facturee: o.avant?.facturee ?? false });
      }
      const rows = tableRows.length ? tableRows : (await readAllRows(s, LIGNES_TABLE)).rows;
      marked = await markLignes(s, rows, marks, (r) => (now.has(str(r.identifiant)) && !old.contenu.lignes.some((o) => o.identifiant === str(r.identifiant)) ? isLibre(r) : str(r.numero_facture) === tag), { kind: "facture-brouillon", id, by: login });
    }
    try {
      const fields = await tableFields(s, FACTURES_TABLE);
      await updateRows(s, FACTURES_TABLE, fields, [oldRow], [newRow], { kind: "facture-brouillon", id, by: login });
    } catch (err) {
      if (!(await undoMarks(s, marked))) console.error(`[factures] brouillon ${id} : lignes non restaurées`);
      throw err;
    }
    return toApi(newRow)!;
  });
}

export function deleteDraft(s: DataSession, id: number, login: string): Promise<void> {
  return exclusive(async () => {
    const { facture } = await getOwnDraft(s, id, login);
    if (FROM_TABLE.includes(facture.type)) {
      const tag = draftTag(id);
      const rows = (await readAllRows(s, LIGNES_TABLE)).rows;
      const marks = new Map<string, { numero_facture: string | null; facturee: boolean | null }>();
      for (const l of facture.contenu.lignes) {
        if (!l.identifiant) continue;
        const r = rows.find((x) => str(x.identifiant) === l.identifiant);
        // Ligne déjà libérée ou reprise ailleurs : on n'y touche pas.
        if (r && str(r.numero_facture) === tag) marks.set(l.identifiant, { numero_facture: l.avant?.numero_facture ?? null, facturee: l.avant?.facturee ?? false });
      }
      await markLignes(s, rows, marks, (r) => str(r.numero_facture) === tag, { kind: "facture-suppression", id, by: login });
    }
    await deleteWhere(s, FACTURES_TABLE, { id });
  });
}

/* ───────── Pièce de caisse (avance) ───────── */

/** Vrai si la pièce existe dans jtrucks_caisse : versement exécuté. */
export async function pieceCaisseValide(s: DataSession, piece: string): Promise<boolean> {
  const p = piece.trim();
  if (!p) return false;
  const ok = (r: Row) => str(r.numero_operation) === p && str(r.type_operation) === "Versement" && str(r.statut) === "EXECUTEE";
  const viaQuery = await runQuery(s, VERIF_PIECE_QUERY, { gm_verification_piece: p }, 20).catch(() => null);
  if (viaQuery && viaQuery.some(ok)) return true;
  if (viaQuery && viaQuery.length < 20) return false;
  // Requête absente (ou réponse non filtrée) : lecture de la table.
  return (await readAllRows(s, CAISSE_TABLE)).rows.some(ok);
}

/* ───────── Émission ───────── */

export function emettre(s: DataSession, id: number, login: string, name: string): Promise<ApiFacture> {
  return exclusive(async () => {
    const { row: oldRow, facture: f, all } = await getOwnDraft(s, id, login);
    const factures = all.map(toApi).filter((x): x is ApiFacture => x !== null);
    const c = f.contenu;

    // Contrôles qui ne dépendent que du brouillon.
    if (f.type === "Avance" && c.avance?.versee && c.avance.justificatif === "caisse") {
      if (!c.avance.piece_caisse) throw new InvalidFacture("Indiquez le numéro de la pièce de caisse du versement de l'avance.");
      if (!(await pieceCaisseValide(s, c.avance.piece_caisse))) {
        throw new InvalidFacture(`La pièce de caisse ${c.avance.piece_caisse} n'est pas un versement exécuté de la caisse.`);
      }
    }
    if (f.type === "Avoir") {
      const ref = c.avoir?.facture_initiale || "";
      const known =
        factures.some((x) => isEmise(x.statut) && x.reference === ref) ||
        (await readAllRows(s, LIGNES_TABLE)).rows.some((r) => str(r.numero_facture) === ref);
      if (!known) throw new InvalidFacture(`Facture initiale ${ref} introuvable parmi les factures émises.`);
    }

    const today = doualaDay();
    const yy = today.slice(2, 4);
    const ref = await referentiel(s);
    let sequence: number;
    let numero: string;
    let reference: string;
    let counterDone: { fields: Field[]; before: Row[] } | null = null;

    // Facture ajustée : numéro de la facture rejetée, avec un marquage, sans compteur.
    const orig = c.reprise ? factures.find((x) => x.id === c.reprise!.facture_id) : null;
    if (c.reprise) {
      if (!orig || orig.statut !== STATUT_REJETEE || !orig.contenu.emission) throw new FactureConflict(`La facture reprise ${c.reprise.reference} n'est plus une facture rejetée.`);
      const deja = factures.find((x) => x.id !== id && x.statut === STATUT_EMISE && x.contenu.reprise?.facture_id === orig.id);
      if (deja) throw new FactureConflict(`La facture ${orig.reference} a déjà été ajustée (${deja.reference}).`);
      if (!c.infos.marquage) throw new InvalidFacture(`Facture ajustée : indiquez le marquage ajouté au numéro (ex. ${orig.contenu.emission.numero}A).`);
      if (c.infos.marquage.toUpperCase() === (orig.contenu.infos.marquage || "").toUpperCase()) throw new InvalidFacture(`Le marquage ${c.infos.marquage} est déjà celui de la facture rejetée : choisissez-en un autre.`);
    }

    if (f.type === "Solde") {
      const av = factures.find((x) => x.id === c.solde?.avance_id);
      if (!av || av.statut !== STATUT_EMISE || !av.contenu.emission) throw new FactureConflict("L'avance à solder n'est plus émise.");
      if (factures.some((x) => x.type === "Solde" && x.statut === STATUT_EMISE && x.contenu.solde?.avance_id === av.id)) throw new FactureConflict(`L'avance ${av.reference} est déjà soldée.`);
      sequence = av.contenu.emission.sequence;
      numero = av.contenu.emission.numero;
      if (!c.client.code) throw new InvalidFacture("Le client n'a pas de code : impossible de numéroter la facture.");
      reference = `${numero}/${yy}/${c.client.code}/${SUFFIX.Solde}`;
      // Solde déjà émis puis rejeté sous ce numéro : il se reprend (même numéro + marquage).
      if (!orig && factures.some((x) => isEmise(x.statut) && x.reference === reference)) {
        throw new FactureConflict(`La référence ${reference} est celle d'un solde rejeté : reprenez-le depuis la liste (bouton « Reprendre ») pour l'ajuster avec un marquage.`);
      }
      checkReferenceLength(reference);
    } else if (orig && orig.contenu.emission) {
      sequence = orig.contenu.emission.sequence;
      numero = orig.contenu.emission.numero;
      reference = ""; // fixée plus bas, avec le marquage
    } else {
      // Compteur du client (d'un client divers : celui de « Clients Divers », code DIV).
      const clients = await readAllRows(s, ref.clientTable);
      const clientRow = c.client.prospect
        ? diversRow(clients.rows)
        : clients.rows.find((r) => str(r.nom) === c.client.nom);
      if (!clientRow) throw new InvalidFacture(c.client.prospect ? `Le client « ${CLIENTS_DIVERS} » (code ${CODE_DIVERS}) n'existe pas dans la liste des clients : ajoutez-le pour numéroter les factures des clients divers.` : `Client ${c.client.nom} introuvable dans la liste des clients.`);
      const nom = str(clientRow.nom);
      const code = c.client.prospect ? str(clientRow.code) : c.client.code || str(clientRow.code);
      if (!code) throw new InvalidFacture(`Le client ${nom} n'a pas de code : impossible de numéroter la facture.`);
      const col = COUNTER[f.type];
      sequence = (num(clientRow[col]) ?? 0) + 1;
      numero = String(sequence).padStart(3, "0");
      reference = `${numero}${c.infos.marquage}/${yy}/${code}/${SUFFIX[f.type]}`;
      if (c.client.prospect) c.client.code = code;
      if (factures.some((x) => isEmise(x.statut) && x.reference === reference)) {
        throw new FactureConflict(`La référence ${reference} existe déjà : vérifiez le compteur de factures du client ${nom}.`);
      }
      checkReferenceLength(reference);
      const fields = await tableFields(s, ref.clientTable);
      const done = await updateRows(s, ref.clientTable, fields, [clientRow], [{ ...clientRow, [col]: sequence }], { kind: "facture-compteur", id, reference, by: login }, ref.clientKey);
      counterDone = { fields, before: done.before };
    }
    if (orig && orig.contenu.emission) {
      // Même année et même code client que la facture rejetée.
      const parts = orig.reference.split("/");
      reference = `${orig.contenu.emission.numero}${c.infos.marquage}/${parts[1] || yy}/${parts[2] || c.client.code}/${SUFFIX[f.type]}`;
      if (factures.some((x) => isEmise(x.statut) && x.reference === reference)) throw new FactureConflict(`La référence ${reference} existe déjà : choisissez un autre marquage.`);
      checkReferenceLength(reference);
    }
    function checkReferenceLength(r: string) {
      // reference : 30 caractères ; numero_facture de jtrucks_facture : 20.
      const max = FROM_TABLE.includes(f.type) ? 20 : 30;
      if (r.length > max) throw new InvalidFacture(`Référence ${r} trop longue (${max} caractères au plus) : raccourcissez le marquage.`);
    }
    async function undoCounter() {
      if (counterDone && !(await restoreRows(s, ref.clientTable, counterDone.fields, counterDone.before, ref.clientKey))) {
        console.error(`[factures] émission ${id} : compteur du client NON restauré (voir les sauvegardes ${ref.clientTable})`);
      }
    }

    // Lignes : la référence remplace « BROUILLON-<id> » (Globale, Avance).
    let marked: Awaited<ReturnType<typeof markLignes>> = null;
    try {
      if (FROM_TABLE.includes(f.type)) {
        const tag = draftTag(id);
        const rows = (await readAllRows(s, LIGNES_TABLE)).rows;
        const marks = new Map(c.lignes.filter((l) => l.identifiant).map((l) => [l.identifiant as string, { numero_facture: reference, facturee: true, tva_ligne: l.tva }]));
        marked = await markLignes(s, rows, marks, (r) => str(r.numero_facture) === tag, { kind: "facture-emission", id, reference, by: login });
      }
    } catch (err) {
      await undoCounter();
      throw err;
    }

    const contenu: Contenu = { ...c, emission: { sequence, numero, date: today } };
    const totaux = computeTotaux(f.type, contenu);
    const newRow = headerRow(id, f.type, STATUT_EMISE, contenu, totaux, {
      reference,
      created_by: oldRow.created_by,
      created_at: oldRow.created_at,
      date_echeance: addDays(today, c.infos.delai_paiement || 0),
      emitted_by: login,
      emitted_at: utcDateTime(),
    });
    try {
      const fields = await tableFields(s, FACTURES_TABLE);
      await updateRows(s, FACTURES_TABLE, fields, [oldRow], [newRow], { kind: "facture-emission", id, reference, by: login, name });
    } catch (err) {
      if (!(await undoMarks(s, marked))) console.error(`[factures] émission ${id} : lignes non restaurées`);
      await undoCounter();
      throw err;
    }
    console.info(`[factures] ${reference} émise par ${login}`);
    return toApi(newRow)!;
  });
}

