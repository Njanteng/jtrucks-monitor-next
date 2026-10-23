/**
 * JTrucks Monitor — Formatters
 * Règle : donnée manquante → "—" (jamais 0 ambigu)
 */

function formatMoney(n, withUnit = true) {
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  const s = Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 0 });
  return withUnit ? `${s} FCFA` : s;
}

function formatNumber(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  return Number(n).toLocaleString("fr-FR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

/** Nettoie les espaces "insécables/étroits" (fr-FR toLocaleString) que la
 * police par défaut de jsPDF ne sait pas dessiner — ils sortaient en "/"
 * dans les montants ("1/270/000"). À appliquer à tout texte écrit dans un
 * PDF (export-pdf.js, export-pdf-facturation.js). */
function cleanPdfCellText(s) {
  return String(s ?? "").replace(/[\u202f\u00a0]/g, " ");
}

/** Format d'affichage commun aux exports : séparateur de milliers français.
 * Ne transforme que les valeurs numériques complètes afin de préserver les
 * références alphanumériques et les données sources. */
function formatPdfNumber(value) {
  const text = String(value ?? "").trim();
  const match = text.match(/^(-?[\d\s]+)([,.]\d+)?(\s*(?:FCFA|L|km|m³|%))?$/i);
  if (!match) return text;
  const number = Number(`${match[1].replace(/\s/g, "")}${match[2] || ""}`.replace(",", "."));
  if (!Number.isFinite(number)) return text;
  const decimals = match[2] ? match[2].slice(1).length : 0;
  return `${formatNumber(number, decimals).replace(/[\u202f\u00a0]/g, " ")}${match[3] || ""}`;
}

/**
 * Convention globale d'affichage des tableaux — détection des données
 * numériques par leur TYPE SOURCE, jamais par le nom de la colonne.
 *
 * Est numérique :
 *  - tout nombre fini (typeof "number") ;
 *  - toute chaîne purement numérique au format français : séparateurs de
 *    milliers (espace/insécable, groupes de 3), virgule ou point décimal,
 *    signe +/-, unité optionnelle (FCFA, L, kg, km, m³, %) — mêmes règles
 *    que formatPdfNumber(). Couvre donc aussi les valeurs DÉJÀ FORMATÉES
 *    ("100 000 FCFA", "1 250 kg", "12,50", "+12,5 %").
 *
 * N'est PAS numérique : booléens, objets, dates ("21/08/2026", ISO),
 * heures ("12:30"), références alphanumériques, texte, "—".
 * La valeur source n'est jamais modifiée : cette fonction ne sert qu'à
 * poser la classe d'alignement .cell-num au rendu des tableaux.
 */
const NUMERIC_DATA_RE = /^[+-]?(?:\d+(?:[.,]\d+)?|\d{1,3}(?:[\u202f\u00a0 ]\d{3})+(?:[.,]\d+)?)(?:\s*(?:FCFA|L|kg|km|m³|%))?$/i;

function isNumericData(value) {
  if (value === null || value === undefined || value === "") return false;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean" || typeof value === "object") return false;
  const text = String(value).trim();
  if (!text || text === "—") return false;
  return NUMERIC_DATA_RE.test(text);
}

function formatPct(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  return `${Number(n).toFixed(digits)} %`;
}

function formatLitres(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  return `${Number(n).toFixed(digits)} L`;
}

/**
 * Affiche une valeur KPI ; si null/undefined → "—" + classe kpi-na
 */
function setKpiValue(elOrId, value, { hint } = {}) {
  const el = typeof elOrId === "string" ? document.getElementById(elOrId) : elOrId;
  if (!el) return;

  const missing = value === null || value === undefined || value === "";
  el.textContent = missing ? "—" : String(value);
  el.classList.toggle("kpi-na", missing);

  const card = el.closest(".kpi-card, .big-card, .mini-kpi");
  if (card) card.classList.toggle("is-na", missing);

  if (hint !== undefined) {
    const hintEl = card?.querySelector(".kpi-card__hint");
    if (hintEl) hintEl.textContent = hint;
  }
}

function parseAmount(v) {
  if (v === null || v === undefined || v === "") return 0;
  const n = parseFloat(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Clé ISO (AAAA-MM-JJ) utilisée en interne pour le tri chronologique et le
 * regroupement par jour des séries de graphiques. Ne pas utiliser pour
 * l'affichage — voir formatDate() ci-dessous.
 */
function dateKey(dstr) {
  if (!dstr) return "";
  return String(dstr).split("T")[0];
}

/**
 * Point 2 — Format d'affichage uniforme JJ/MM/AAAA, utilisé partout où une
 * date est présentée à l'utilisateur (tableaux, listes, cartes, explorateur,
 * historiques, alertes, dossiers). dateKey() reste inchangée pour le tri
 * et le regroupement internes.
 */
function formatDate(dstr) {
  const iso = dateKey(dstr);
  if (!iso) return null;
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return null;
  return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
}

/** Supprime les accents pour des comparaisons robustes (Reçu/Versé…) */
function stripAccents(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Tri par défaut des listes de dossiers — du plus récent au plus ancien.
 * Aucune donnée FormSolution n'est modifiée, aucun champ n'est ajouté : on
 * lit uniquement les champs de date déjà présents.
 *
 * Ordre de référence (voir la demande "Modifier l'ordre d'affichage des
 * dossiers") :
 *   1. date de création du dossier si elle existe et correspond réellement
 *      à la création (clés génériques de création),
 *   2. sinon lastUpdate (champ unique de référence déjà utilisé par tout le
 *      projet pour le filtrage de période, cf. formsolution.js),
 *   3. sinon le champ de date métier déjà utilisé par le module
 *      (date_commande, dateOperation, date_sortie, date_depart_effectif…).
 * Lignes sans date exploitable → conservées en fin de liste (ordre stable).
 */
const CREATION_DATE_KEYS = [
  "date_creation",
  "dateCreation",
  "creationDate",
  "created_at",
  "createdAt",
  "created",
  "date_created",
  "dateCreated"
];

const BUSINESS_DATE_KEYS_BY_MODULE = {
  commandes: ["date_commande", "date_creation"],
  commandes_global: ["date_commande", "date_creation"],
  factures: ["date_facture", "dateOperation"],
  facturation: ["date_facture", "dateOperation"],
  facturation_principale: ["date_facture", "dateOperation"],
  facturelignes: ["date_chargement", "date_livraison"],
  voyages_periode: ["date_depart_effectif", "date_chargement_effectif", "date_depart", "date_retour_effectif"],
  voyages_temps_reel: ["date_depart_effectif", "date_chargement_effectif", "date_depart", "date_retour_effectif"],
  voyage: ["date_depart_effectif", "date_chargement_effectif", "date_depart", "date_retour_effectif"],
  caisse: ["dateOperation"],
  guerite: ["date_sortie"],
  carburation: []
};

function parseDateTimestamp(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  const str = String(value).trim();
  if (!str) return null;
  const t = new Date(str).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Premier timestamp valide trouvé dans `fields` (dans l'ordre), sinon null. */
function firstValidTimestamp(row, fields) {
  for (const key of fields || []) {
    if (!key) continue;
    const t = parseDateTimestamp(row?.[key]);
    if (t !== null) return t;
  }
  return null;
}

function getDossierSortTimestamp(row, moduleKey) {
  const creation = firstValidTimestamp(row, CREATION_DATE_KEYS);
  if (creation !== null) return creation;
  const lastUpdate = parseDateTimestamp(row?.lastUpdate);
  if (lastUpdate !== null) return lastUpdate;
  const business = BUSINESS_DATE_KEYS_BY_MODULE[moduleKey] || [];
  return firstValidTimestamp(row, business);
}

/** Tri descendant (récent → ancien), stable : les égalités de date et les
 * lignes sans date conservent leur ordre d'origine. Retourne une copie. */
function sortDossiersRecents(rows, moduleKey) {
  return (rows || [])
    .map((row, index) => ({
      row,
      ts: getDossierSortTimestamp(row, moduleKey),
      index
    }))
    .sort((a, b) => {
      const ta = a.ts === null ? -Infinity : a.ts;
      const tb = b.ts === null ? -Infinity : b.ts;
      if (tb !== ta) return tb - ta;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/**
 * Point 3 — Caisse : Encaissements = opérations de type "Reçu",
 * Décaissements = opérations de type "Versé" (comparaison insensible à la
 * casse et aux accents pour tolérer les variantes FormSolution).
 */
function isCaisseRecu(type) {
  return stripAccents(type).trim().toLowerCase() === "recu";
}
function isCaisseVerse(type) {
  return stripAccents(type).trim().toLowerCase() === "verse";
}

function statusClass(statut) {
  const s = String(statut || "").toLowerCase();
  const norm = stripAccents(s).trim();
  /* Convention globale : statut REJETÉE / REJETEE (toute variante commençant
     par "rejet") → badge rouge (.status-badge.danger), même famille visuelle
     que le badge "Paiement". Centralisé ici : tout tableau à colonne STATUT
     rendu via badgeHtml/statusClass l'applique automatiquement. */
  if (norm.startsWith("rejet")) return "danger";
  if (norm === "recu") return "success";
  if (norm === "verse") return "danger";
  if (["validé", "valide", "terminé", "termine", "done", "payée", "paye", "entrée", "actif", "disponible"].some((k) => s.includes(k))) {
    if (s.includes("refus") || s.includes("annul")) return "danger";
    if (s.includes("attente")) return "warning";
    if (s.includes("cours") || s.includes("mission") || s.includes("valid")) return s.includes("termin") || s.includes("pay") || s.includes("done") ? "success" : "primary";
    return "success";
  }
  if (s.includes("attente") || s.includes("pending")) return "warning";
  if (s.includes("cours") || s.includes("progress") || s.includes("valid")) return "primary";
  if (s.includes("refus") || s.includes("reject") || s.includes("annul")) return "danger";
  if (s.includes("bloqu")) return "dark";
  if (s.includes("brouillon") || s.includes("draft") || s.includes("non soumis")) return "neutral";
  if (s.includes("paiement") || s.includes("décaiss") || s.includes("decaiss")) return "danger";
  if (s.includes("versement") || s.includes("encaiss")) return "success";
  if (s.includes("sortie")) return "info";
  if (s.includes("termin") || s.includes("done") || s.includes("pay")) return "success";
  return "neutral";
}
