/**
 * JTrucks Monitor — Règles métier & agrégats
 * Aligné sur dashboardv10.html (+ spécification §3 du prompt connexion)
 */

function isVoyageEnCours(v, now = new Date()) {
  const departStr = v.date_depart_effectif || v.date_chargement_effectif || "";
  if (!departStr) return false;
  const depart = new Date(departStr);
  if (isNaN(depart.getTime()) || depart > now) return false;

  const retourStr = v.date_retour_effectif || v.date_livraison_effective || "";
  if (!retourStr) return true;
  const retour = new Date(retourStr);
  if (isNaN(retour.getTime())) return true;
  return retour >= now;
}

function getVoyagesEnCours() {
  const now = new Date();
  return getAllVoyages().filter((v) => isVoyageEnCours(v, now));
}

/**
 * Exception Exploitation (carte "Ressources disponibles") — camions,
 * chauffeurs et assistants disponibles ne doivent jamais dépendre du
 * filtre de période global : on utilise ici la source voyages_temps_reel
 * (même vue, chargée sans filtre de date) plutôt que getAllVoyages().
 */
function getAllVoyagesTempsReel() {
  return Store.data.voyages_temps_reel || [];
}

function getVoyagesEnCoursTempsReel() {
  const now = new Date();
  return getAllVoyagesTempsReel().filter((v) => isVoyageEnCours(v, now));
}

/**
 * ENCAISSEMENTS / DÉCAISSEMENTS — logique de référence (FormSolution, vue
 * jtrucks_caisse_periode) :
 *  - Seules les opérations de statut EXECUTEE (ou EXÉCUTÉE) sont retenues.
 *  - Parmi celles-ci : type "versement" → Encaissements ; tout autre type
 *    → Décaissements.
 * Remplace intégralement l'ancienne logique basée sur les types
 * "Reçu" / "Versé", qui ne correspond pas à la règle métier attendue.
 */
function isCaisseExecutee(row) {
  const s = String((row && row.statut) || "").toUpperCase().trim();
  return s === "EXECUTEE" || s === "EXÉCUTÉE";
}
function isCaisseVersement(row) {
  return String((row && row.type) || "").toLowerCase().trim() === "versement";
}
function isCaissePaiement(row) {
  return stripAccents(String((row && row.type) || "")).toLowerCase().trim() === "paiement";
}
function getCaisseTotals() {
  const caisse = (Store.data.caisse || []).filter(isCaisseExecutee);
  let encaissements = 0;
  let decaissements = 0;
  caisse.forEach((r) => {
    const montant = parseAmount(r.montant);
    if (isCaisseVersement(r)) encaissements += montant;
    else if (isCaissePaiement(r)) decaissements += montant;
  });
  return { encaissements, decaissements };
}

/**
 * Nouveaux KPI Caisse — nombre d'opérations (par nature et par statut).
 * Réutilisent isCaisseExecutee() / isCaisseVersement(), déjà en place.
 */
function countCaisseEncaissements(rows) {
  return (rows || []).filter(isCaisseExecutee).filter(isCaisseVersement).length;
}
function countCaisseDecaissements(rows) {
  return (rows || []).filter(isCaisseExecutee).filter(isCaissePaiement).length;
}
function countCaisseOperationsExecutees(rows) {
  return (rows || []).filter(isCaisseExecutee).length;
}
function normalizeStatutCaisse(v) {
  return stripAccents(String(v || "")).toUpperCase().trim();
}
function isCaisseValideeNonExecutee(row) {
  const s = normalizeStatutCaisse(row && row.statut);
  return (s === "VALIDEE" || s === "VALIDE") && !isCaisseExecutee(row);
}
function countCaisseOperationsValideesNonExecutees(rows) {
  return (rows || []).filter(isCaisseValideeNonExecutee).length;
}

function sumMontant(rows) {
  return (rows || []).reduce((s, r) => s + parseAmount(r.montant), 0);
}

function sumMontantTtc(rows) {
  return (rows || []).reduce((s, r) => s + parseAmount(r.montant_ttc), 0);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Bloc 4 (prompt "dernières modifications") — Remplacement complet de
 * la logique "Montant TTC facturé", strictement alignée sur
 * dashboardv22.html (fonctions getFactures() / getTotalFacture()) :
 *   - Seules les factures dont le champ RÉEL `statutFacture` (vue
 *     jtrucks_factures_periode) vaut VALIDEE sont retenues.
 *   - Le montant est la somme de `montant_ttc` sur ces factures.
 * Aucune autre condition, aucune heuristique de mots-clés.
 * ══════════════════════════════════════════════════════════════════
 */
function normalizeStatutFacture(v) {
  return stripAccents(String(v || "")).toUpperCase().trim();
}

/**
 * CORRECTIF — le champ RÉEL renvoyé par FormSolution pour le "Statut de
 * paiement" d'une facture n'est pas toujours exposé sous la clé exacte
 * `statutFacture` (variantes observées : `statutpaiement`, `statut_paiement`,
 * `StatutPaiement`…). On récupère donc la valeur en cherchant, parmi les
 * clés réelles de la facture, la première qui — une fois débarrassée des
 * underscores/espaces et mise en minuscule — correspond à "statutpaiement"
 * ou "statutfacture". Si `statutFacture` existe bien tel quel, il est
 * retrouvé en premier (Object.keys conserve l'ordre d'insertion / clé
 * existante prioritaire). Aucune donnée FormSolution n'est modifiée : on ne
 * fait que LIRE la bonne valeur pour les calculs de KPI.
 */
function normalizeFieldKeyForLookup(k) {
  return String(k || "").toLowerCase().replace(/[_\s]/g, "");
}

function getStatutPaiementValue(row) {
  if (!row) return "";
  if (row.statutFacture !== undefined && row.statutFacture !== null && row.statutFacture !== "") {
    return row.statutFacture;
  }
  for (const k of Object.keys(row)) {
    const nk = normalizeFieldKeyForLookup(k);
    if (nk === "statutpaiement" || nk === "statutfacture") {
      if (row[k] !== undefined && row[k] !== null && row[k] !== "") return row[k];
    }
  }
  return "";
}

/**
 * Logique HISTORIQUE (module Finance / computeFinances() uniquement) —
 * inchangée : une facture n'alimente "Montant TTC facturé" (Finance) que
 * si son statut vaut exactement VALIDEE/VALIDE. Isolée dans sa propre
 * fonction pour ne JAMAIS être affectée par la nouvelle règle du KPI
 * "Factures validées" du module Facturation ci-dessous (portée de la
 * correction : uniquement les 2 KPI + le graphique du module Facturation).
 */
function getFacturesStatutValideeStrict(rows) {
  return (rows || []).filter((r) => normalizeStatutFacture(getStatutPaiementValue(r)) === "VALIDEE");
}

/** Montant TTC facturé (Finance) — identique à getTotalFacture() de dashboardv22.html, non modifié. */
function computeMontantTtcFacture(rows) {
  return getFacturesStatutValideeStrict(rows).reduce((s, r) => s + parseAmount(r.montant_ttc), 0);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * KPI "Factures payées" / "Factures validées" (module Facturation) —
 * nouvelle logique basée exclusivement sur le champ RÉEL `statutFacture`
 * (libellé UI "Statut Paiement", exposé par FormSolution).
 *
 * - Factures payées   : Statut de paiement = PAYÉ (uniquement).
 * - Factures validées : Statut de paiement renseigné (non vide), quelle
 *   que soit sa valeur (PAYÉ, EN ATTENTE, PARTIELLEMENT PAYÉ, NON PAYÉ…).
 * ══════════════════════════════════════════════════════════════════
 */
const STATUT_PAIEMENT_PAYE = "PAYE"; // "PAYÉ" une fois les accents retirés/normalisé

/** Une facture est "payée" uniquement si Statut de paiement = PAYÉ. */
function isFacturePayee(row) {
  return normalizeStatutFacture(getStatutPaiementValue(row)) === STATUT_PAIEMENT_PAYE;
}

function getFacturesPayees(rows) {
  return (rows || []).filter(isFacturePayee);
}

function countFacturesPayeesReel(rows) {
  return getFacturesPayees(rows).length;
}

/** KPI "Montant des factures payées" — somme des Montants TTC des factures payées (statut = PAYÉ). */
function computeMontantFacturesPayees(rows) {
  return getFacturesPayees(rows).reduce((s, r) => s + parseAmount(r.montant_ttc), 0);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * KPI "Factures en attente de paiement" (module Facturation).
 *
 * Une facture est "en attente de paiement" UNIQUEMENT lorsque son Statut
 * de paiement (champ réel `statutFacture`, lu via getStatutPaiementValue)
 * vaut, une fois normalisé (sans accents, majuscules, espaces retirés),
 * exactement ACCEPTE. Le nombre et le montant utilisent exactement le
 * MÊME ensemble de factures (getFacturesEnAttentePaiement) : jamais une
 * autre logique pour l'un ou l'autre.
 * ══════════════════════════════════════════════════════════════════
 */
const STATUT_PAIEMENT_ACCEPTE = "ACCEPTE";
const STATUT_PAIEMENT_EN_ATTENTE = "EN ATTENTE";

/** Une facture est "en attente de paiement" si Statut de paiement = ACCEPTÉ ou EN ATTENTE. */
function isFactureEnAttentePaiement(row) {
  const s = normalizeStatutFacture(getStatutPaiementValue(row));
  return s === STATUT_PAIEMENT_ACCEPTE || s === STATUT_PAIEMENT_EN_ATTENTE;
}

/** Factures en attente de paiement (statut = ACCEPTE), même ensemble pour le nombre et le montant. */
function getFacturesEnAttentePaiement(rows) {
  return (rows || []).filter(isFactureEnAttentePaiement);
}

function countFacturesEnAttentePaiement(rows) {
  return getFacturesEnAttentePaiement(rows).length;
}

/** KPI "Montant des factures en attente de paiement" — somme des Montants TTC des factures (statut = ACCEPTE). */
function computeMontantFacturesEnAttentePaiement(rows) {
  return getFacturesEnAttentePaiement(rows).reduce((s, r) => s + parseAmount(r.montant_ttc), 0);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * CORRECTIF — KPI "Factures validées" (module Facturation).
 *
 * Ancienne logique (INCORRECTE, retirée) : toute facture dont le Statut
 * de paiement était renseigné (non vide) était comptée comme "validée".
 * Cela mélangeait deux notions différentes : le statut de PAIEMENT
 * (PAYÉ / EN ATTENTE / PARTIELLEMENT PAYÉ…) et le statut du DOSSIER dans
 * le circuit de validation (workflow).
 *
 * Nouvelle logique (CORRECTE) : une facture est "validée" uniquement
 * lorsque la colonne Décision du dossier (statut du dossier / workflow —
 * affichée dans le tableau des factures, ex. "Statut Dossier") vaut
 * exactement VALIDE. Les autres décisions (Correction, En validation,
 * Refusée, etc.) ne sont jamais comptées comme validées.
 *
 * Le champ réel renvoyé par FormSolution pour cette décision de dossier
 * n'a pas de nom de clé garanti à l'identique d'un déploiement à l'autre
 * (variantes déjà observées ailleurs dans ce fichier pour le statut de
 * paiement) : on recherche donc, parmi les clés réelles de la facture,
 * la première correspondant à "decision" ou à "statut" + "dossier" (une
 * fois débarrassée des accents/underscores/espaces et mise en minuscule),
 * après avoir d'abord tenté les noms de champs les plus probables.
 * ══════════════════════════════════════════════════════════════════
 */
const FACTURE_DECISION_FIELDS = [
  "decision",
  "Decision",
  "Décision",
  "statutDossier",
  "statut_dossier",
  "decisionDossier",
  "decision_dossier",
  "workflowDecision",
  "decision_workflow"
];

/** Valeur brute de la Décision / Statut du dossier d'une facture (aucune donnée modifiée, lecture seule). */
function getFactureDecisionValue(row) {
  if (!row) return "";
  for (const field of FACTURE_DECISION_FIELDS) {
    const v = row[field];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  for (const k of Object.keys(row)) {
    const nk = normalizeFieldKeyForLookup(stripAccents(k));
    if (nk === "decision" || (nk.includes("statut") && nk.includes("dossier"))) {
      if (row[k] !== undefined && row[k] !== null && row[k] !== "") return row[k];
    }
  }
  return "";
}

function normalizeDecisionValue(v) {
  return stripAccents(String(v || "")).toUpperCase().trim();
}

/** Une facture est "validée" uniquement lorsque Décision = VALIDE. */
function isFactureDecisionValidee(row) {
  return normalizeDecisionValue(getFactureDecisionValue(row)) === "VALIDE";
}

/** KPI "Factures validées" (module Facturation) — factures dont la Décision (statut du dossier) = VALIDE. */
function getFacturesValidees(rows) {
  return (rows || []).filter(isFactureDecisionValidee);
}

/**
 * Histogramme "Montant facturé - Évolution" — entièrement piloté par le
 * filtre de dates actif (PeriodState) : une barre par jour calendaire de la
 * période sélectionnée (7 jours → 7 barres, 30 jours → 30 barres, période
 * personnalisée → une barre par jour de l'intervalle), y compris les jours
 * sans facture (barre à 0), contrairement aux séries "dernières dates avec
 * données" utilisées ailleurs (seriesCaParJour).
 *
 * Portée des données : `rows` doit être la liste COMPLÈTE des factures
 * établies (même source que le KPI "Factures établies" — aucun filtre de
 * statut), afin que la somme des barres soit toujours strictement égale
 * au montant affiché par ce KPI. Ne jamais passer ici les factures
 * validées ou payées (voir renderFacturation()).
 *
 * Date utilisée pour chaque facture : premier champ de date de facture
 * disponible, avec repli sur `lastUpdate` si aucune autre date n'existe.
 */
const FACTURE_DATE_FIELDS = ["date_facture", "dateFacture", "date_emission", "dateEmission"];

function getFactureDateForHistogram(row) {
  for (const field of FACTURE_DATE_FIELDS) {
    if (row && row[field]) return row[field];
  }
  return row ? row.lastUpdate : "";
}

function seriesFacturationHistogram(rows) {
  const now = new Date();
  let end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start;

  if (PeriodState.customFrom && PeriodState.customTo) {
    const from = new Date(PeriodState.customFrom);
    const to = new Date(PeriodState.customTo);
    if (!isNaN(from.getTime()) && !isNaN(to.getTime())) {
      start = from;
      end = to;
    }
  }
  if (!start) {
    if (PeriodState.dayOffset !== null) {
      end.setDate(end.getDate() - PeriodState.dayOffset);
      start = new Date(end);
    } else {
      // "7 jours" → 7 barres (aujourd'hui + les 6 jours précédents), etc.
      const n = PeriodState.currentDays || 7;
      start = new Date(end);
      start.setDate(start.getDate() - (n - 1));
    }
  }

  const map = {};
  (rows || []).forEach((r) => {
    const d = dateKey(getFactureDateForHistogram(r) || "");
    if (d) map[d] = (map[d] || 0) + parseAmount(r.montant_ttc);
  });

  const labels = [];
  const values = [];
  const cur = new Date(start);
  // Sécurité anti boucle infinie si dates invalides
  let guard = 0;
  while (cur <= end && guard < 400) {
    const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
    labels.push(`${String(cur.getDate()).padStart(2, "0")}/${String(cur.getMonth() + 1).padStart(2, "0")}`);
    values.push(map[key] || 0);
    cur.setDate(cur.getDate() + 1);
    guard++;
  }

  return { labels, values };
}

/**
 * Bornes [start, end] (Date locale) de la période active (PeriodState — le
 * filtre de période global du Dashboard). Miroir exact de
 * seriesFacturationHistogram : personnalisé → plage exacte ; "Aujourd'hui" →
 * un seul jour ; sinon currentDays (7 → aujourd'hui + les 6 jours précédents).
 */
function getPeriodCalendarRange() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start;

  if (PeriodState.customFrom && PeriodState.customTo) {
    const from = new Date(PeriodState.customFrom);
    const to = new Date(PeriodState.customTo);
    if (!isNaN(from.getTime()) && !isNaN(to.getTime())) {
      return { start: from, end: to };
    }
  }
  if (PeriodState.dayOffset !== null) {
    // Aujourd'hui / Hier : un seul jour.
    const day = new Date(end);
    day.setDate(day.getDate() - PeriodState.dayOffset);
    return { start: day, end: day };
  } else {
    // Périodes calendaires nommées : l'axe démarre exactement au jour-frontière
    // (1er du mois, lundi de la semaine, 1er du trimestre/semestre, 1er janvier)
    // — cohérent avec la fenêtre serveur `d-currentDays,*` qui débute au même
    // jour (daysSince(boundary) jours en arrière = boundary). Les autres cas
    // (7/30 derniers jours, personnalisé sans dates…) suivent currentDays.
    switch (PeriodState.label) {
      case "Ce mois":
        start = startOfMonth(now);
        break;
      case "Cette semaine": {
        const day = (now.getDay() + 6) % 7;
        start = new Date(end);
        start.setDate(start.getDate() - day);
        break;
      }
      case "Ce trimestre":
        start = startOfQuarter(now);
        break;
      case "Ce semestre":
        start = startOfSemester(now);
        break;
      case "Cette année":
        start = startOfYear(now);
        break;
      default: {
        const n = PeriodState.currentDays || 7;
        start = new Date(end);
        start.setDate(start.getDate() - (n - 1));
      }
    }
  }
  return { start, end };
}

/**
 * Série de graphique entièrement pilotée par le filtre de période global
 * (PeriodState) : un point par jour calendaire pour les périodes courtes
 * (≤ 62 jours : 7 → 7 barres, 30 → 30 barres, "Ce mois" → les jours du mois,
 * personnalisé → chaque jour de l'intervalle) et un point par mois pour les
 * périodes longues (Ce trimestre/semestre/année, personnalisé étendu), afin
 * de rester lisible. Jours/mois sans donnée inclus (0) : l'axe X couvre
 * exactement la période sélectionnée. Utilisée uniquement par les graphiques
 * du Dashboard — les autres séries (seriesCaParJour / seriesCountParJour)
 * restent inchangées pour leurs appelants existants.
 *
 * @param {Array} rows lignes déjà filtrées par la période côté serveur
 * @param {Function} getDateValue(row) → champ de date (repli déjà appliqué)
 * @param {Function} agg(acc, row) → cumul (somme montant, comptage…)
 */
function seriesParPeriode(rows, getDateValue, agg) {
  const { start, end } = getPeriodCalendarRange();
  const spanDays = Math.round((end - start) / 86400000) + 1;
  const monthly = spanDays > 62;

  const map = {};
  (rows || []).forEach((r) => {
    const d = dateKey(getDateValue(r) || "");
    if (!d) return;
    const key = monthly ? d.substring(0, 7) : d;
    map[key] = agg(map[key], r);
  });

  const labels = [];
  const values = [];
  const cur = new Date(start);
  let guard = 0;
  while (cur <= end && guard < 800) {
    const key = monthly
      ? `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`
      : `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
    labels.push(
      monthly
        ? `${String(cur.getMonth() + 1).padStart(2, "0")}/${cur.getFullYear()}`
        : `${String(cur.getDate()).padStart(2, "0")}/${String(cur.getMonth() + 1).padStart(2, "0")}`
    );
    values.push(map[key] || 0);
    if (monthly) cur.setMonth(cur.getMonth() + 1);
    else cur.setDate(cur.getDate() + 1);
    guard++;
  }

  return { labels, values };
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Bloc 5 (prompt "dernières modifications") — Remplacement complet de la
 * logique des LISTES des applications (Commandes, Voyages, Caisse,
 * Carburation, Facturation, Guérite), reprise à l'identique de la fonction
 * shouldExcludeRow() de dashboardv22.html :
 *   1) référence nulle/vide  → dossier ignoré
 *   2) montant nul ou = 0 (champ dépendant du module) → dossier ignoré
 *   3) workflowStatus = START → dossier ignoré (brouillon non soumis)
 * Remplace l'ancienne logique isRowVide() (qui ne regardait que les
 * colonnes déjà mises en forme pour l'affichage, pas les champs source).
 * ══════════════════════════════════════════════════════════════════
 */
const MONTANT_FIELD_BY_MODULE = {
  commandes: "montant",
  factures: "montant_ttc",
  voyages_periode: "montant_voyage",
  caisse: "montant"
  // guerite, carburation : pas de champ montant dans la vue → pas de contrôle
};

function shouldExcludeRow(row, moduleKey) {
  // Carburation : la nouvelle vue FormSolution n'expose plus de champ
  // `reference` sur ces dossiers (structure cuves/consommation), ce qui
  // excluait systématiquement TOUS les dossiers et vidait la liste
  // Ravitaillements. Ces dossiers sont identifiés par lastUpdate, pas par
  // référence : on ne leur applique donc pas ce contrôle.
  if (moduleKey !== "carburation") {
    if (row.reference === null || row.reference === undefined || row.reference === "") {
      return true;
    }
  }

  const montantField = MONTANT_FIELD_BY_MODULE[moduleKey];
  if (montantField) {
    const val = parseAmount(row[montantField]);
    if (!val) return true; // absent, non numérique ou = 0
  }

  const status = row.workflowStatus;
  if (status !== undefined && status !== null) {
    let statusStr = "";
    if (typeof status === "string") statusStr = status.toUpperCase();
    else if (typeof status === "object") {
      statusStr = String(status.id || status.name || status.value || "").toUpperCase();
    }
    if (statusStr === "START") return true;
  }

  return false;
}

function filterValidRows(rows, moduleKey) {
  return (rows || []).filter((r) => !shouldExcludeRow(r, moduleKey));
}

/**
 * ══════════════════════════════════════════════════════════════════
 * NOUVELLE LOGIQUE CARBURATION (remplace intégralement l'ancienne
 * implémentation — getDernierDossierCarburation / matchCuveLabel /
 * extractCuveQuantite / computeStockCuves / computeTotalLitres).
 *
 * Les vues FormSolution ont évolué : l'ancienne vue ne renvoie plus
 * directement les informations nécessaires au calcul du volume des
 * cuves. Référence désormais unique pour toute la partie Carburation :
 *   - getNestedValue()            → lecture sécurisée d'un chemin imbriqué
 *   - getConsommationCarburant()  → consommation totale de carburant
 *   - getStockCarburant()         → quantité restante dans les cuves
 * ══════════════════════════════════════════════════════════════════
 */

/** Lecture sécurisée d'un chemin imbriqué ("a.b.c") sur un objet. */
function getNestedValue(obj, path) {
  if (!path) return obj;
  const parts = path.split(".");
  let current = obj;
  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = current[part];
    } else {
      return undefined;
    }
  }
  return current;
}

/**
 * ──────────────────────────────────────────────────────────────────
 * Identification d'une carburation RÉELLEMENT EXÉCUTÉE (workflow
 * FormSolution), par opposition à une simple demande — créée ou déjà
 * approuvée (`approved`), mais pas encore exécutée. Une demande, même
 * approuvée, ne doit jamais être utilisée pour calculer un KPI.
 *
 * On ne se contente PAS de tester la simple présence technique de
 * `cuves` ou de `carburation.Execution` : on regarde d'abord le statut
 * métier réel du dossier (workflowStatus / statut / étape), avec les
 * mêmes conventions que celles déjà utilisées ailleurs dans le projet
 * (ex. shouldExcludeRow — workflowStatus = START → brouillon). La
 * présence de données d'exécution concrètes (Cuve20/Cuve30
 * consommation_totale réellement renseignées) ne sert qu'en dernier
 * recours, si le dossier ne porte aucun champ de statut exploitable.
 * ──────────────────────────────────────────────────────────────────
 */
const CARBURATION_STATUT_DEMANDE_KEYWORDS = [
  "START",
  "DRAFT",
  "BROUILLON",
  "CREE",
  "CREATED",
  "NOUVEAU",
  "DEMANDE",
  "SOUMIS",
  "EN_ATTENTE",
  "ATTENTE",
  "PENDING",
  "APPROUVE",
  "APPROVED",
  "VALIDE",
  "VALIDEE"
];
const CARBURATION_STATUT_EXECUTEE_KEYWORDS = [
  "EXECUTE",
  "EXECUTEE",
  "EXECUTED",
  "REALISE",
  "REALISEE",
  "CLOTURE",
  "CLOTUREE",
  "TERMINE",
  "TERMINEE",
  "DONE",
  "FINALISE",
  "FINALISEE"
];

/** Concatène, en une seule chaîne normalisée, tous les champs de statut
 * plausibles d'un dossier Carburation (racine + sous-objet `carburation`). */
function getCarburationStatutBlob(dossier) {
  if (!dossier || typeof dossier !== "object") return "";
  const candidates = [
    dossier.workflowStatus,
    dossier.statut,
    dossier.statutCarburation,
    dossier.statut_carburation,
    dossier.etape,
    dossier.phase,
    dossier.typeDemande,
    dossier.type,
    getNestedValue(dossier, "carburation.workflowStatus"),
    getNestedValue(dossier, "carburation.statut"),
    getNestedValue(dossier, "carburation.etape")
  ];
  return stripAccents(
    candidates
      .map((v) => {
        if (v === null || v === undefined) return "";
        if (typeof v === "object") return String(v.id || v.name || v.value || "");
        return String(v);
      })
      .join(" ")
  ).toUpperCase();
}

/** Un dossier Carburation contient-il des valeurs d'exécution réellement
 * renseignées (et non simplement la présence de la clé) ? Sert uniquement
 * de filet de sécurité quand aucun champ de statut exploitable n'existe. */
function hasExecutionDataCarburation(dossier) {
  const exec = getNestedValue(dossier, "carburation.Execution");
  if (!exec || typeof exec !== "object") return false;
  const c20 = getNestedValue(exec, "Cuve20.consommation_totale");
  const c30 = getNestedValue(exec, "Cuve30.consommation_totale");
  return (
    (c20 !== undefined && c20 !== null && !Number.isNaN(parseAmount(c20))) ||
    (c30 !== undefined && c30 !== null && !Number.isNaN(parseAmount(c30)))
  );
}

/**
 * Détermine si un dossier Carburation correspond à une carburation
 * réellement exécutée, selon le workflow métier FormSolution (et non une
 * simple demande créée ou approuvée en attente d'exécution).
 */
function isCarburationDossierExecutee(dossier) {
  const blob = getCarburationStatutBlob(dossier);
  if (blob) {
    if (CARBURATION_STATUT_EXECUTEE_KEYWORDS.some((k) => blob.includes(k))) return true;
    if (CARBURATION_STATUT_DEMANDE_KEYWORDS.some((k) => blob.includes(k))) return false;
  }
  // Aucun champ de statut exploitable trouvé : filet de sécurité basé sur
  // la présence de données d'exécution réellement renseignées.
  return hasExecutionDataCarburation(dossier);
}

/**
 * Parcourt tous les dossiers Carburation du plus récent au plus ancien
 * (tri par lastUpdate décroissant) et retourne le premier qui correspond
 * à une carburation réellement exécutée (ignore les demandes créées ou
 * approuvées non encore exécutées). Retourne null si aucune carburation
 * exécutée n'est trouvée.
 */
function getDerniereCarburationExecutee(dossiers) {
  const sorted = [...(dossiers || [])].sort((a, b) => {
    const da = new Date(a.lastUpdate || 0);
    const db = new Date(b.lastUpdate || 0);
    return db - da;
  });
  for (const dossier of sorted) {
    if (isCarburationDossierExecutee(dossier)) return dossier;
  }
  return null;
}

/**
 * Consommation totale de carburant — somme, sur tous les dossiers
 * Carburation de la période (Store.data.carburation), des
 * consommation_totale de Cuve20 et Cuve30 (dossier.carburation.Execution).
 */
function getConsommationCarburant() {
  const data = Store.data.carburation || [];
  let total = 0;
  data.forEach((item) => {
    const exec = getNestedValue(item, "carburation.Execution");
    if (exec) {
      const c20 = parseAmount(getNestedValue(exec, "Cuve20.consommation_totale"));
      const c30 = parseAmount(getNestedValue(exec, "Cuve30.consommation_totale"));
      total += c20 + c30;
    }
  });
  return total;
}

/** Normalise un identifiant pour comparaison tolérante (accents/espaces/tirets ignorés). */
function normalizeCuveId(s) {
  return stripAccents(String(s || ""))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * Recherche récursive (profondeur limitée) de la première clé dont le nom
 * correspond (insensible à la casse) quelque part dans un objet imbriqué.
 * Sert de filet de sécurité quand la structure réelle FormSolution place
 * un champ à un niveau différent de celui attendu.
 */
function findValueByKeyDeep(obj, keyNameLower, maxDepth = 6) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return undefined;
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === keyNameLower) return obj[k];
  }
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v && typeof v === "object") {
      const found = findValueByKeyDeep(v, keyNameLower, maxDepth - 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Recherche récursive (profondeur limitée) du premier tableau contenant
 * des éléments avec un champ "id" ressemblant à une cuve (ex. "CUVE20M3"),
 * quel que soit le nom/emplacement exact de ce tableau dans le dossier.
 */
function findCuvesArrayDeep(obj, maxDepth = 6) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return null;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (
      Array.isArray(v) &&
      v.some((item) => item && typeof item === "object" && normalizeCuveId(item.id).includes("CUVE"))
    ) {
      return v;
    }
  }
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v && typeof v === "object") {
      const found = findCuvesArrayDeep(v, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Quantité restante dans les cuves — JAMAIS recalculée à partir des
 * consommations. Règle stricte :
 *   1) récupérer tous les dossiers de Carburation (source non filtrée
 *      par la période — Store.data.carburation_stock, avec repli sur
 *      Store.data.carburation si la vue dédiée est vide/indisponible) ;
 *   2) trier les dossiers par lastUpdate du plus récent au plus ancien ;
 *   3) ne garder que le dossier le plus récent ;
 *   4) lire directement les quantités déjà enregistrées dans ce
 *      dossier, via dernier.cuves ou, si nécessaire,
 *      dernier.carburation.Cuve20m3.quantite / .Cuve30m3.quantite.
 * Utilisée partout où le tableau de bord affiche la Quantité restante
 * Cuve 20 m³, Cuve 30 m³, et le Volume total des cuves (= somme des deux).
 */
function getStockCarburant() {
  // ⚠️ Un tableau vide [] est "truthy" en JS : un simple `||` ne bascule
  // jamais sur le repli. On teste donc explicitement la longueur.
  const data =
    Store.data.carburation_stock && Store.data.carburation_stock.length
      ? Store.data.carburation_stock
      : Store.data.carburation || [];

  if (!data.length) return { cuve20: null, cuve30: null, total: null, dernier: null };

  // Règle métier : ne jamais utiliser une simple demande (créée ou
  // approuvée) — uniquement la carburation la plus récente réellement
  // exécutée (voir getDerniereCarburationExecutee / isCarburationDossierExecutee).
  const dernier = getDerniereCarburationExecutee(data);

  if (!dernier) {
    if (window.console && console.warn) {
      console.warn(
        "[JTrucks Monitor] Aucune carburation réellement exécutée trouvée parmi les dossiers " +
          "Carburation (uniquement des demandes créées/approuvées en attente d'exécution)."
      );
    }
    return { cuve20: null, cuve30: null, total: null, dernier: null };
  }

  let cuve20 = null;
  let cuve30 = null;

  // 1) Essayer via le tableau 'cuves' — priorité à la correspondance exacte
  // par identifiant (id == "CUVE20M3" / "CUVE30M3"), avec repli sur
  // l'ancienne correspondance par libellé/position si l'id exact est
  // absent (anciens formats de dossiers Carburation). On cherche d'abord
  // 'cuves' à la racine du dossier, puis — si absent — n'importe où dans
  // le dossier (structure FormSolution pouvant varier).
  let cuves = getNestedValue(dernier, "cuves");
  if (!Array.isArray(cuves) || !cuves.length) {
    cuves = findCuvesArrayDeep(dernier);
  }
  if (Array.isArray(cuves) && cuves.length > 0) {
    const findById = (idWanted) => cuves.find((c) => normalizeCuveId(c.id) === idWanted);
    const findByLabel = (needle) =>
      cuves.find((c) =>
        stripAccents(String(c.nom || c.libelle || c.type || c.identifiant || ""))
          .toUpperCase()
          .includes(needle)
      );
    const readQuantite = (c) =>
      c ? (c.quantite ?? c.quantite_restante ?? c.stock ?? c.niveau ?? c.valeur) : undefined;
    const parNom20 = findById("CUVE20M3") || findByLabel("20");
    const parNom30 = findById("CUVE30M3") || findByLabel("30");
    const q20 = parNom20 ? readQuantite(parNom20) : cuves.length >= 1 ? readQuantite(cuves[0]) : undefined;
    const q30 = parNom30 ? readQuantite(parNom30) : cuves.length >= 2 ? readQuantite(cuves[1]) : undefined;
    cuve20 = q20 !== undefined ? parseAmount(q20) : null;
    cuve30 = q30 !== undefined ? parseAmount(q30) : null;
  }

  // 2) Sinon, lire directement dernier.carburation.Cuve20m3.quantite / Cuve30m3.quantite
  if (cuve20 === null) {
    const v = getNestedValue(dernier, "carburation.Cuve20m3.quantite");
    if (v !== undefined) cuve20 = parseAmount(v);
  }
  if (cuve30 === null) {
    const v = getNestedValue(dernier, "carburation.Cuve30m3.quantite");
    if (v !== undefined) cuve30 = parseAmount(v);
  }

  // 3) Dernier repli : recherche profonde de "Cuve20m3"/"Cuve30m3" (ou
  // variantes de casse) n'importe où dans le dossier, puis de leur champ
  // "quantite" à l'intérieur.
  if (cuve20 === null) {
    const bloc20 = findValueByKeyDeep(dernier, "cuve20m3");
    const v = bloc20 && typeof bloc20 === "object" ? findValueByKeyDeep(bloc20, "quantite") : undefined;
    if (v !== undefined) cuve20 = parseAmount(v);
  }
  if (cuve30 === null) {
    const bloc30 = findValueByKeyDeep(dernier, "cuve30m3");
    const v = bloc30 && typeof bloc30 === "object" ? findValueByKeyDeep(bloc30, "quantite") : undefined;
    if (v !== undefined) cuve30 = parseAmount(v);
  }

  const total = cuve20 === null && cuve30 === null ? null : (cuve20 || 0) + (cuve30 || 0);

  if (cuve20 === null && cuve30 === null && window.console && console.warn) {
    // Aide au diagnostic : un dossier Carburation existe bien, mais aucune
    // des structures connues (cuves[] / carburation.CuveXXm3 / recherche
    // profonde) n'a été trouvée dedans. Le JSON complet est loggé pour
    // permettre d'identifier le nom exact des champs à utiliser.
    console.warn(
      "[JTrucks Monitor] Stock cuves introuvable dans le dernier dossier Carburation. " +
        "Copiez le JSON ci-dessous pour ajuster la lecture des champs :",
      JSON.parse(JSON.stringify(dernier))
    );
  }

  return { cuve20, cuve30, total, dernier };
}

/**
 * Règle métier — KPI "Montant Commandes" (carte Finance & carte Commandes) :
 * le montant correspond à la somme des montants des commandes dont le
 * statut n'est NI REJETE NI ANNUELLE. Tous les autres statuts (VALIDE,
 * DISPATCHEE, ENREGISTREE, A_CORRIGER…) sont inclus. Comparaison
 * insensible à la casse et aux accents pour tolérer les variantes
 * FormSolution (REJETÉE, ANNULÉE…).
 */
function isCommandeStatutRejete(r) {
  const s = stripAccents(String((r && r.statut) || "")).toUpperCase().trim();
  return s === "REJETE" || s === "REJETEE" || s === "REJET" || s.startsWith("REJET");
}

function isCommandeStatutAnnulee(r) {
  const s = stripAccents(String((r && r.statut) || "")).toUpperCase().trim();
  return s === "ANNUELLE" || s === "ANNULEE" || s === "ANNULE" || s.startsWith("ANNU");
}

function isCommandeExclueDuMontant(r) {
  return isCommandeStatutRejete(r) || isCommandeStatutAnnulee(r);
}

function getCommandesEligiblesMontant(rows) {
  return (rows || []).filter((r) => !isCommandeExclueDuMontant(r));
}

/**
 * Règle métier — KPI "Commandes validées" (carte Commandes) :
 * une commande est validée si son statut vaut VALIDE ou DISPATCHEE
 * (une commande DISPATCHEE a déjà été validée puis dispatchée).
 * Comparaison insensible à la casse et aux accents (variantes
 * FormSolution : VALIDÉE, DISPATCHÉE…).
 */
function isCommandeValideeOuDispatchee(r) {
  const s = stripAccents(String((r && r.statut) || "")).toUpperCase().trim();
  return s === "VALIDE" || s === "VALIDEE" || s.startsWith("DISPATCH");
}

function getCommandesValideesOuDispatchees(rows) {
  return (rows || []).filter(isCommandeValideeOuDispatchee);
}

function countCommandesValideesOuDispatchees(rows) {
  return getCommandesValideesOuDispatchees(rows).length;
}

function sumMontantCommandesValideesOuDispatchees(rows) {
  return getCommandesValideesOuDispatchees(rows).reduce((s, r) => s + parseAmount(r.montant), 0);
}

/**
 * KPI "Validées" (page module Commande) — statut strictement VALIDE /
 * VALIDEE (statut réel FormSolution, double E). Comparaison insensible
 * à la casse et aux accents.
 */
function isCommandeValidee(r) {
  const s = stripAccents(String((r && r.statut) || "")).toUpperCase().trim();
  return s === "VALIDE" || s === "VALIDEE";
}

/**
 * KPI "Dispatchées" (page module Commande) — statut strictement DISPATCHEE.
 * Une commande "Dispatchée" est une commande dont le statut vaut
 * DISPATCHEE (comparaison insensible à la casse et aux accents).
 */
function isCommandeDispatchee(r) {
  const s = stripAccents(String((r && r.statut) || "")).toUpperCase().trim();
  return s.startsWith("DISPATCH");
}

function isCommandeTermineeOuValidee(r) {
  const wf = String(r.statut || "").toUpperCase();
  return wf.includes("DISPATCHEE") || wf.includes("VALIDEE");
}

function countCommandesTermineesOuValidees(rows) {
  return (rows || []).filter(isCommandeTermineeOuValidee).length;
}

/**
 * KPI "Commandes annulées" (modal/section Commandes) — statut réel
 * FormSolution (champ `statut`), comparaison insensible à la casse et
 * aux accents (tolère ANNUELLE / ANNULEE / ANNULÉE / ANNULE). Même
 * définition que isCommandeStatutAnnulee pour garantir que le nombre
 * KPI correspond exactement aux lignes de la liste détaillée.
 */
function isCommandeAnnulee(r) {
  return isCommandeStatutAnnulee(r);
}
function countCommandesAnnulees(rows) {
  return (rows || []).filter(isCommandeAnnulee).length;
}

function getChauffeurs() {
  return Store.employes.filter((e) =>
    (e.fonction || "").toLowerCase().includes("chauffeur")
  );
}

function getAssistants() {
  return Store.employes.filter((e) =>
    (e.fonction || "").toLowerCase().includes("assistant")
  );
}

function buildChauffeurMissionSet() {
  const set = new Set();
  getVoyagesEnCours().forEach((v) => {
    const nom = v.chauffeur_nom || v.chauffeur || "";
    const mat = v.chauffeur_matricule || "";
    if (nom) set.add(nom.trim().toLowerCase());
    if (mat) set.add(mat.trim().toLowerCase());
  });
  return set;
}

function buildAssistantMissionSet() {
  const set = new Set();
  getVoyagesEnCours().forEach((v) => {
    const nom = v.assistant_nom || v.assistant || "";
    const mat = v.assistant_matricule || "";
    if (nom) set.add(nom.trim().toLowerCase());
    if (mat) set.add(mat.trim().toLowerCase());
  });
  return set;
}

function buildVehiculeMissionSet() {
  const set = new Set();
  getVoyagesEnCours().forEach((v) => {
    const immat = v.vehicule_immatriculation || v.vehicule || "";
    const ident = v.vehicule_identifiant || "";
    if (immat) set.add(immat.trim().toLowerCase());
    if (ident) set.add(ident.trim().toLowerCase());
  });
  return set;
}

function isEmployeInMission(e, missionSet) {
  const nom = (e.nom || "").trim().toLowerCase();
  const prenom = (e.prenoms || "").trim().toLowerCase();
  const mat = (e.matricule || "").trim().toLowerCase();
  if (nom && missionSet.has(nom)) return true;
  if (prenom && missionSet.has(prenom)) return true;
  if (mat && missionSet.has(mat)) return true;
  const full = `${nom} ${prenom}`.trim();
  return !!(full && missionSet.has(full));
}

function isVehiculeInMission(v, missionSet) {
  const immat = (v.immatriculation || "").trim().toLowerCase();
  const ident = (v.identifiant || "").trim().toLowerCase();
  return (
    (immat && missionSet.has(immat)) || (ident && missionSet.has(ident))
  );
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Correctif KPI "Total des camions" (Exploitation) — un camion est
 * strictement un véhicule dont la catégorie (champ `categorie` de la
 * table des véhicules FormSolution) vaut "TRACTEUR". Aucune autre
 * méthode de calcul (comptage global du parc, heuristique sur le type,
 * etc.) ne doit être utilisée pour ce total.
 * ══════════════════════════════════════════════════════════════════
 */
function normalizeCategorieVehicule(v) {
  return stripAccents(String((v && v.categorie) || "")).toUpperCase().trim();
}
function isVehiculeTracteur(v) {
  return normalizeCategorieVehicule(v) === "TRACTEUR";
}
function getVehiculesTracteurs() {
  return (Store.vehicules || []).filter(isVehiculeTracteur);
}

function getFlotteAvailability() {
  const voyagesEnCours = getVoyagesEnCoursTempsReel();
  const immatEnMission = new Set(
    voyagesEnCours.map((v) => v.vehicule_immatriculation).filter(Boolean)
  );
  // Total des camions = uniquement les véhicules de catégorie TRACTEUR.
  const tracteurs = getVehiculesTracteurs();
  const total = tracteurs.length;
  const enMission = tracteurs.filter((v) => {
    const immat = (v.immatriculation || v.identifiant || "").trim();
    return immat && immatEnMission.has(immat);
  }).length;
  return {
    total,
    enMission,
    dispo: Math.max(0, total - enMission),
    pct: total > 0 ? ((total - enMission) / total) * 100 : 0
  };
}

function getChauffeurAvailability() {
  const voyagesEnCours = getVoyagesEnCoursTempsReel();
  const enMission = new Set(
    voyagesEnCours.map((v) => v.chauffeur_nom).filter(Boolean)
  ).size;
  const total = Store.employes.filter((e) =>
    (e.fonction || "").toLowerCase().startsWith("chauffeur")
  ).length;
  return {
    total,
    enMission,
    dispo: Math.max(0, total - enMission),
    pct: total > 0 ? ((total - enMission) / total) * 100 : 0
  };
}

function getAssistantAvailability() {
  const voyagesEnCours = getVoyagesEnCoursTempsReel();
  const enMission = new Set(
    voyagesEnCours
      .map((v) => v.assistant_nom)
      .filter((v) => v && v !== "—")
  ).size;
  const total = Store.employes.filter((e) =>
    (e.fonction || "").trim().toLowerCase() === "assistant chauffeur"
  ).length;
  return {
    total,
    enMission,
    dispo: Math.max(0, total - enMission),
    pct: total > 0 ? ((total - enMission) / total) * 100 : 0
  };
}

/**
 * ───────── Guérite — KPI Entrées / Sorties ─────────
 * La référence est EXCLUSIVEMENT le champ `statut` des mouvements de
 * Guérite (aucune heuristique de mots-clés sur motif/decision_sortie).
 * Normalisation tolérante aux accents / casse / espaces ("Entrée",
 * "ENTREE", "entrée"…).
 *
 * KPI Entrées  → statut = "Entrée" uniquement.
 * KPI Sorties  → statut = "Entrée" OU "Sortie" (logique volontairement
 *                différente du KPI Entrées, cf. demande).
 * Tout autre statut (En attente, Annulé, Brouillon, …) n'est jamais compté.
 */
function isGueriteEntree(row) {
  return stripAccents(String(row?.statut || "")).trim().toLowerCase() === "entree";
}

function isGueriteSortie(row) {
  const s = stripAccents(String(row?.statut || "")).trim().toLowerCase();
  return s === "entree" || s === "sortie";
}

/**
 * Mouvements guérite — mêmes règles strictes que la page Guérite
 * (isGueriteEntree / isGueriteSortie) : le compte affiché est toujours
 * exactement égal au nombre de lignes du drill-down correspondant.
 */
function computeGueriteStats() {
  const gue = Store.data.guerite || [];
  return {
    total: gue.length,
    entrees: gue.filter(isGueriteEntree).length,
    sorties: gue.filter(isGueriteSortie).length
  };
}

/** Agrégats financiers principaux */
function computeFinances() {
  const cmd = Store.data.commandes || [];
  const fact = Store.data.factures || [];
  const { encaissements, decaissements } = getCaisseTotals();

  // Le KPI "Montant Commandes" (carte Finance) représente le montant total
  // des commandes de la période filtrée (caPrevisionnel). On n'additionne
  // plus jamais les commandes terminées à cette valeur (ancien caTotal,
  // supprimé).
  // Règle métier : exclues les commandes REJETE et ANNUELLE ; tous les
  // autres statuts (dont VALIDEE/DISPATCHEE) sont comptabilisés.
  const caPrevisionnel = sumMontant(getCommandesEligiblesMontant(cmd));
  // Montant TTC facturé = logique dashboardv22.html (factures statutFacture=VALIDEE)
  const factTTC = computeMontantTtcFacture(fact);
  const solde = encaissements - decaissements;

  const refs = new Set(
    cmd.map((r) => r.numero_commande || r.reference || "").filter(Boolean)
  );

  return {
    caPrevisionnel,
    factTTC,
    encaissements,
    decaissements,
    solde,
    cmdDistinct: refs.size,
    nbCmd: cmd.length,
    nbFact: fact.length
  };
}

/**
 * Modification 1 (suite) — Évolution du KPI Finance corrigé.
 * La carte Finance affiche désormais caPrevisionnel (Montant total des
 * commandes de la période) : sa tendance doit donc être calculée sur la
 * même base (commandes, pas commandes terminées), via la fenêtre étendue
 * dédiée (commandes_extended).
 */
function computeCaPrevisionnelEvolution() {
  const fin = computeFinances();
  const caPrev = fin.caPrevisionnel;
  const now = new Date();
  const periodDays = PeriodState.currentDays === 0 ? 1 : PeriodState.currentDays;
  const currentStart = new Date(now);
  currentStart.setDate(currentStart.getDate() - periodDays);
  const prevStart = new Date(now);
  prevStart.setDate(prevStart.getDate() - periodDays * 2);

  const extended =
    Store.data.commandes_extended || Store.data.commandes || [];

  const prevCaPrev = getCommandesEligiblesMontant(extended)
    .filter((r) => {
      const dstr = r.lastUpdate || r.date_commande || "";
      if (!dstr) return false;
      const dt = new Date(dstr);
      return dt >= prevStart && dt < currentStart;
    })
    .reduce((s, r) => s + parseAmount(r.montant), 0);

  let evo;
  if (prevCaPrev === 0 && caPrev === 0) evo = 0;
  else if (prevCaPrev === 0) evo = 100;
  else if (caPrev === 0) evo = -100;
  else {
    const raw = ((caPrev - prevCaPrev) / prevCaPrev) * 100;
    evo = Math.max(-1000, Math.min(1000, raw));
  }

  return { caPrevisionnel: caPrev, prevCaPrevisionnel: prevCaPrev, evo };
}

function computeDureeMoyenneVoyages() {
  const allVoy = getAllVoyages();
  let dureeTotale = 0;
  let n = 0;
  allVoy.forEach((v) => {
    const depart = v.date_depart_effectif || v.date_depart;
    const retour = v.date_retour_effectif || v.date_retour;
    if (depart && retour) {
      const d1 = new Date(depart);
      const d2 = new Date(retour);
      if (!isNaN(d1) && !isNaN(d2) && d2 >= d1) {
        dureeTotale += (d2 - d1) / (1000 * 60 * 60);
        n++;
      }
    }
  });
  return n > 0 ? dureeTotale / n : null; // heures
}

function formatDureeHeures(h) {
  if (h === null || h === undefined) return null;
  const hours = Math.floor(h);
  const mins = Math.round((h - hours) * 60);
  return `${hours}h ${String(mins).padStart(2, "0")}`;
}

function computeTauxTransformation() {
  const allCmd = Store.data.commandes || [];
  const nbVoy = getAllVoyages().length;
  return allCmd.length > 0 ? (nbVoy / allCmd.length) * 100 : null;
}

/** Série journalière des montants (dernières N dates présentes) */
function seriesCaParJour(rows, n = 14) {
  const map = {};
  (rows || []).forEach((r) => {
    const d = dateKey(r.lastUpdate || r.date_commande || "");
    if (d) map[d] = (map[d] || 0) + parseAmount(r.montant);
  });
  const sorted = Object.keys(map).sort();
  const lastN = sorted.slice(-n);
  return {
    labels: lastN.map((d) => d.substring(5).replace("-", "/")),
    values: lastN.map((d) => map[d])
  };
}

function seriesCountParJour(rows, dateFields, n = 14) {
  const map = {};
  (rows || []).forEach((r) => {
    let d = "";
    for (const f of dateFields) {
      if (r[f]) {
        d = dateKey(r[f]);
        break;
      }
    }
    if (d) map[d] = (map[d] || 0) + 1;
  });
  const sorted = Object.keys(map).sort();
  const lastN = sorted.slice(-n);
  return {
    labels: lastN.map((d) => d.substring(5).replace("-", "/")),
    values: lastN.map((d) => map[d])
  };
}

function seriesHourly() {
  const allItems = [
    ...(Store.data.commandes || []),
    ...getAllVoyages(),
    ...(Store.data.factures || []),
    ...(Store.data.caisse || [])
  ];
  const hours = Array(24).fill(0);
  allItems.forEach((r) => {
    const d =
      r.lastUpdate ||
      r.date_commande ||
      r.date_livraison ||
      r.dateOperation ||
      "";
    if (d) {
      const dt = new Date(d);
      if (!isNaN(dt)) {
        const h = dt.getHours();
        if (h >= 0 && h < 24) hours[h] += 1;
      }
    }
  });
  return {
    labels: hours.map((_, i) => `${String(i).padStart(2, "0")}h`),
    values: hours
  };
}

function countByStatut(rows) {
  const counts = {};
  (rows || []).forEach((r) => {
    const s = r.statut || "INCONNU";
    counts[s] = (counts[s] || 0) + 1;
  });
  const labels = Object.keys(counts).filter((k) => k !== "INCONNU");
  return { labels, values: labels.map((k) => counts[k]), raw: counts };
}

function topMap(map, limit = 5) {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, value]) => ({ name, value }));
}

function computeTopClients() {
  const allCmd = Store.data.commandes || [];
  const clientMap = {};
  allCmd.forEach((r) => {
    const c = r.client_nom || r.client || "";
    if (c && c !== "N/C") {
      clientMap[c] = (clientMap[c] || 0) + parseAmount(r.montant);
    }
  });
  return topMap(clientMap).map((x) => ({
    name: x.name,
    value: formatMoney(x.value) || "—",
    raw: x.value
  }));
}

function computeTopChauffeurs() {
  // Modification 2 : tous les KPI doivent être calculés uniquement sur les
  // données déjà filtrées par la période sélectionnée (plus de fenêtre fixe
  // indépendante du filtre global).
  const voy30 = getAllVoyages();
  const chauffeurs = getChauffeurs();
  const chauffeurMap = {};
  voy30.forEach((r) => {
    const c = r.chauffeur_nom || r.chauffeur || "";
    if (!c || c === "N/C") return;
    const match = chauffeurs.some((e) => {
      const nom = (e.nom || "").trim().toLowerCase();
      const prenom = (e.prenoms || "").trim().toLowerCase();
      const full = `${nom} ${prenom}`.trim();
      const cLower = c.trim().toLowerCase();
      return cLower === nom || cLower === prenom || cLower === full;
    });
    if (match || !chauffeurs.length) {
      chauffeurMap[c] = (chauffeurMap[c] || 0) + 1;
    }
  });
  return topMap(chauffeurMap).map((x) => ({
    name: x.name,
    value: `${x.value} voyage${x.value > 1 ? "s" : ""}`,
    raw: x.value
  }));
}

function computeTopVehicules() {
  const voy30 = getAllVoyages();
  const vehMap = {};
  voy30.forEach((r) => {
    const v = r.vehicule_immatriculation || r.vehicule || "";
    if (v && v !== "N/C") vehMap[v] = (vehMap[v] || 0) + 1;
  });
  return topMap(vehMap).map((x) => ({
    name: x.name,
    value: `${x.value} voyage${x.value > 1 ? "s" : ""}`,
    raw: x.value
  }));
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Module Voyage — chauffeurs / véhicules MOBILISÉS (cohérence KPI ↔ détail).
 *
 * Les deux KPI « Chauffeurs mobilisés » et « Véhicules mobilisés » et leurs
 * vues détaillées sont dérivés du MÊME dataset que la liste des voyages :
 * une seule source, aucun écart possible entre le chiffre de la carte et le
 * nombre de lignes uniques de la vue détaillée.
 *
 * Chauffeur : identité par matricule (repli sur nom) → un même chauffeur
 * référencé par son matricule sur un voyage et par son nom sur un autre
 * n'est compté qu'une seule fois.
 * Véhicule : identité par immatriculation (repli sur `vehicule`).
 * ══════════════════════════════════════════════════════════════════
 */

/** Recherche l'employé (Store.employes) correspondant à un chauffeur. */
function findEmployeForChauffeur(employes, matricule, nom) {
  const mat = (matricule || "").trim().toLowerCase();
  const nm = (nom || "").trim().toLowerCase();
  if (mat) {
    const hit = (employes || []).find((e) => String(e.matricule || "").trim().toLowerCase() === mat);
    if (hit) return hit;
  }
  if (!nm) return null;
  return (employes || []).find((e) => {
    const enom = (e.nom || "").trim().toLowerCase();
    const eprenom = (e.prenoms || "").trim().toLowerCase();
    return nm === enom || nm === eprenom || nm === `${enom} ${eprenom}`.trim();
  }) || null;
}

function computeVoyageChauffeurStats(dataset) {
  const employes = Store.employes || [];
  const byMatricule = new Map();
  employes.forEach((e) => {
    const k = stripAccents(String(e.matricule || "")).toLowerCase();
    if (k) byMatricule.set(k, e);
  });

  // Clé canonique : un chauffeur référencé par son matricule sur un voyage
  // et par son nom sur un autre est ramené au MÊME employé (via Store.employes)
  // → compté une seule fois. Sans correspondance, repli matricule puis nom.
  const canonicalKey = (matricule, nom) => {
    const matK = stripAccents(String(matricule || "")).trim().toLowerCase();
    if (matK && byMatricule.has(matK)) return `emp:${matK}`;
    const emp = findEmployeForChauffeur(employes, matricule, nom);
    if (emp && emp.matricule) return `emp:${stripAccents(String(emp.matricule)).toLowerCase()}`;
    return `raw:${matK || stripAccents(String(nom || "")).trim().toLowerCase()}`;
  };

  const map = new Map();
  (dataset || []).forEach((r) => {
    const matricule = (r.chauffeur_matricule || "").trim();
    const nom = (r.chauffeur_nom || r.chauffeur || "").trim();
    if (!(matricule || nom) || nom === "N/C") return;
    const key = canonicalKey(matricule, nom);
    if (!map.has(key)) {
      const emp = findEmployeForChauffeur(employes, matricule, nom);
      map.set(key, {
        matricule: matricule || (emp && emp.matricule) || "—",
        nom: nom || (emp && emp.nom) || "—",
        fonction: (emp && emp.fonction) || "—",
        voyages: 0
      });
    }
    map.get(key).voyages += 1;
  });
  return Array.from(map.values());
}

function computeVoyageVehiculeStats(dataset) {
  const parc = Store.vehicules || [];
  const byImmat = new Map();
  const byIdent = new Map();
  parc.forEach((v) => {
    const immat = stripAccents(String(v.immatriculation || "")).trim().toLowerCase();
    const ident = stripAccents(String(v.identifiant || "")).trim().toLowerCase();
    if (immat && !byImmat.has(immat)) byImmat.set(immat, v);
    if (ident && !byIdent.has(ident)) byIdent.set(ident, v);
  });

  const map = new Map();
  (dataset || []).forEach((r) => {
    const immat = (r.vehicule_immatriculation || r.vehicule || "").trim();
    if (!immat || immat === "N/C") return;
    const normKey = stripAccents(immat).toLowerCase();
    if (!map.has(normKey)) {
      const v = byImmat.get(normKey) || byIdent.get(normKey) || null;
      map.set(normKey, {
        immatriculation: immat || "—",
        categorie: (v && v.categorie) || "—",
        identifiant: (v && v.identifiant) || "—",
        chassis: (v && v.chassis_tr) || "—",
        marque: (v && v.marque) || "—",
        modele: (v && v.modele) || "—",
        voyages: 0
      });
    }
    map.get(normKey).voyages += 1;
  });
  return Array.from(map.values());
}

/**
 * ⚠️ Superseded — n'est plus appelée par computeCarbuStats() (voir
 * getVoyagesCarburesExecutes() ci-dessus). Comptait tout voyage avec un
 * champ `carburant` > 0, y compris ceux issus d'une simple demande créée
 * ou approuvée mais jamais exécutée — ne respecte pas la règle métier.
 * Conservée (non supprimée) au cas où elle serait référencée ailleurs.
 *
 * Modification Carburation (évolutions dashboard) — un même voyage peut
 * apparaître dans plusieurs enregistrements de ravitaillement ; le KPI
 * "Nombre de voyages carburés" doit compter les voyages DISTINCTS ayant
 * reçu au moins une carburation, et non le nombre total de ravitaillements.
 * On déduplique donc par référence de voyage (repli sur immatriculation +
 * date de départ si aucune référence n'est exposée).
 */
function countVoyagesCarbures(voy) {
  const set = new Set();
  (voy || []).forEach((r) => {
    if (parseAmount(r.carburant) <= 0) return;
    const key =
      r.reference ||
      r.numero_voyage ||
      `${r.vehicule_immatriculation || r.vehicule || ""}|${r.date_depart_effectif || r.date_depart || r.lastUpdate || ""}`;
    if (key) set.add(key);
  });
  return set.size;
}

/**
 * KPI "Nombre de voyages" (section Carburation) — remplace countVoyagesCarbures()
 * (qui comptait tout voyage avec un champ `carburant` > 0, y compris ceux
 * issus d'une simple demande créée ou approuvée mais jamais exécutée).
 * Ne compte désormais que les voyages rattachés à un dossier Carburation
 * réellement exécuté (isCarburationDossierExecutee), source de vérité
 * Store.data.carburation — jamais les demandes créées/approuvées/en attente.
 */
function getVoyagesCarburesExecutes() {
  const data = Store.data.carburation || [];
  const set = new Set();
  data.forEach((dossier) => {
    if (!isCarburationDossierExecutee(dossier)) return;
    const voyageId =
      dossier.numero_voyage ||
      dossier.reference_voyage ||
      dossier.voyage_reference ||
      getNestedValue(dossier, "carburation.numero_voyage") ||
      getNestedValue(dossier, "carburation.voyage") ||
      dossier.reference ||
      `${dossier.vehicule_immatriculation || dossier.vehicule || ""}|${dossier.lastUpdate || ""}`;
    if (voyageId) set.add(voyageId);
  });
  return set.size;
}

/**
 * Coût estimé carburant = Quantité totale × Prix du litre saisi par
 * l'utilisateur (aucune donnée de prix unitaire n'étant exposée par
 * FormSolution, ce prix est fourni manuellement côté dashboard).
 */
function computeCoutEstimeCarburant(prixLitre, totalLitres) {
  const prix = parseAmount(prixLitre);
  if (!prix || prix <= 0) return null;
  return (totalLitres ?? getConsommationCarburant()) * prix;
}

/**
 * ══════════════════════════════════════════════════════════════════
 * KPI "Volume Consommé" / "Nombre de voyages" (section Carburation) —
 * règle métier exacte fournie par FormSolution : un dossier Carburation
 * porte un champ `statut` réel (ex. "EXECUTEE", "APPROUVEE", "ORDONNEE"…)
 * et, une fois exécuté, un objet `Execution.consommation_index` (ex.
 * { "statut": "EXECUTEE", "Execution": { "consommation_index": 180 } }).
 * On tolère que ces deux champs soient exposés soit à la racine du
 * dossier, soit sous `dossier.carburation` (mêmes conventions que
 * getCarburationStatutBlob()/getNestedValue() ci-dessus, déjà en place
 * dans ce fichier), sans aucune autre heuristique de mots-clés.
 * ══════════════════════════════════════════════════════════════════
 */
function isDossierCarburationExecutee(dossier) {
  const statut =
    (dossier && dossier.statut) ?? getNestedValue(dossier, "carburation.statut");
  return normalizeStatutFacture(statut) === "EXECUTEE";
}

function ageFromNaissance(dateNaissance) {
  if (!dateNaissance) return null;
  const d = new Date(dateNaissance);
  if (isNaN(d)) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}

function yearsSince(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d)) return null;
  return (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
}

function computeAdminStats() {
  const employes = Store.employes;
  const fonctions = {};
  employes.forEach((e) => {
    const f = e.fonction || "Non renseigné";
    fonctions[f] = (fonctions[f] || 0) + 1;
  });

  const ages = employes.map((e) => ageFromNaissance(e.date_naissance)).filter((a) => a !== null);
  const ageMoyen =
    ages.length > 0 ? ages.reduce((a, b) => a + b, 0) / ages.length : null;

  const ageBins = { "18-25": 0, "26-35": 0, "36-45": 0, "46-55": 0, "56+": 0 };
  ages.forEach((a) => {
    if (a <= 25) ageBins["18-25"]++;
    else if (a <= 35) ageBins["26-35"]++;
    else if (a <= 45) ageBins["36-45"]++;
    else if (a <= 55) ageBins["46-55"]++;
    else ageBins["56+"]++;
  });

  const ancBins = {
    "<1 an": 0,
    "1-3 ans": 0,
    "3-5 ans": 0,
    "5-10 ans": 0,
    ">10 ans": 0
  };
  let hasAnciennete = false;
  employes.forEach((e) => {
    const y = yearsSince(e.date_embauche);
    if (y === null) return;
    hasAnciennete = true;
    if (y < 1) ancBins["<1 an"]++;
    else if (y < 3) ancBins["1-3 ans"]++;
    else if (y < 5) ancBins["3-5 ans"]++;
    else if (y < 10) ancBins["5-10 ans"]++;
    else ancBins[">10 ans"]++;
  });

  return {
    effectif: employes.length,
    fonctionsDistinctes: Object.keys(fonctions).length,
    ageMoyen,
    chauffeurs: getChauffeurs().length,
    fonctions,
    ageBins,
    ancBins,
    hasAnciennete,
    hasAges: ages.length > 0
  };
}

/** Activité récente dérivée des lastUpdate */
function buildRecentActivity(limit = 12) {
  const items = [];
  const push = (row, text, color) => {
    const raw = row.lastUpdate || row.date_commande || row.dateOperation || "";
    if (!raw) return;
    const dt = new Date(raw);
    if (isNaN(dt)) return;
    items.push({
      time: dt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
      ts: dt.getTime(),
      text,
      color
    });
  };

  (Store.data.commandes || []).forEach((r) =>
    push(r, `Commande ${r.reference || r.numero_commande || ""} — ${r.statut || ""}`, "primary")
  );
  (Store.data.factures || []).forEach((r) =>
    push(r, `Facture ${r.reference || r.numero_facture || ""} — ${formatMoney(parseAmount(r.montant_ttc)) || ""}`, "info")
  );
  (Store.data.caisse || []).forEach((r) =>
    push(
      r,
      `Caisse ${r.type || ""} ${formatMoney(parseAmount(r.montant)) || ""}`,
      isCaisseRecu(r.type) ? "success" : "warning"
    )
  );
  getAllVoyages().forEach((r) =>
    push(r, `Voyage ${r.reference || r.numero_voyage || ""} — ${r.statut || ""}`, "primary")
  );
  (Store.data.guerite || []).forEach((r) =>
    push(r, `Guérite ${r.vehicule_immatriculation || r.reference || ""}`, "info")
  );

  return items.sort((a, b) => b.ts - a.ts).slice(0, limit);
}

/**
 * Point 1 — Affichage de la durée d'un voyage : en heures jusqu'à 48h
 * incluses, puis automatiquement en jours au-delà (ex. 104h → "4 j").
 */
function formatDureeAlerte(heures) {
  const h = Math.floor(heures);
  if (h <= 48) return `${h}h`;
  const jours = Math.floor(h / 24);
  return `${jours} j`;
}

/**
 * Alertes dérivées (pas de vue alerts dédiée).
 * TODO : enrichir si FormSolution expose une vue incidents.
 */
function buildAlerts(limit = 8) {
  const alerts = [];
  getAllVoyages().forEach((v) => {
    if (isVoyageEnCours(v) && !v.date_retour_effectif && !v.date_livraison_effective) {
      const depart = v.date_depart_effectif || v.date_chargement_effectif;
      if (depart) {
        const ageH = (Date.now() - new Date(depart).getTime()) / 36e5;
        if (ageH > 48) {
          alerts.push({
            severity: "warning",
            icon: "bi-clock-history",
            title: `Voyage long sans retour — ${v.reference || v.numero_voyage || ""}`,
            meta: `${v.vehicule_immatriculation || ""} · ${formatDureeAlerte(ageH)}`
          });
        }
      }
    }
  });
  (Store.data.factures || []).forEach((f) => {
    const s = (f.statut || f.workflow || "").toLowerCase();
    if (s.includes("refus") || s.includes("reject")) {
      alerts.push({
        severity: "danger",
        icon: "bi-x-octagon",
        title: `Facture refusée — ${f.reference || f.numero_facture || ""}`,
        meta: f.client_nom || f.client || ""
      });
    }
  });
  return alerts.slice(0, limit);
}

/* Règles uniques du module Exploitation : elles sont réutilisées par le
 * dashboard, le module, les modales et les drill-down. */
function normalizeExploitationStatus(value) {
  return stripAccents(String(value || "")).toUpperCase().trim();
}
function isVoyageExploitationActif(voyage) {
  return ["ENREGISTRE", "VALIDE", "BRIEFE"].includes(normalizeExploitationStatus(voyage?.statut));
}
function getVoyagesExploitationEnMission() {
  return getAllVoyagesTempsReel().filter(isVoyageExploitationActif);
}
/* ── Référentiels du module Exploitation ─────────────────────────────
 * Valeurs métier EXACTES (source de vérité unique, aucune valeur en dur
 * ailleurs) :
 *  - Véhicules : catégorie (champ `categorie` de la table des véhicules)
 *    ∈ {TRACTEUR, BENNE, ENGIN}.
 *  - Chauffeurs : 5 fonctions exactes (Store.employes, champ `fonction`).
 *  - Assistants : une seule fonction exacte : "ASSISTANT CHAUFFEUR".
 * La comparaison se fait sur des valeurs normalisées
 * (normalizeFonctionString : accents/casse/tirets/espaces), jamais
 * sur des `includes()` partiels. */
const CATEGORIES_VEHICULES_EXPLOITATION = ["TRACTEUR", "BENNE", "ENGIN"];
const FONCTIONS_CHAUFFEURS_EXPLOITATION = [
  "CHAUFFEUR SEMI-REMORQUE",
  "CHAUFFEUR PETITE VOITURE",
  "CHAUFFEUR ENGIN",
  "CHAUFFEUR",
  "CHAUFFEUR CHALENGER"
];
const FONCTION_ASSISTANT_CHAUFFEUR = "ASSISTANT CHAUFFEUR";

/** Normalise une fonction métier : accents, casse, tirets, espacements. */
function normalizeFonctionString(value) {
  return stripAccents(String(value || ""))
    .toUpperCase()
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function normalizeFonctionEmploye(e) {
  return normalizeFonctionString(e && e.fonction);
}
function getVehiculesExploitation() {
  return (Store.vehicules || []).filter((v) =>
    CATEGORIES_VEHICULES_EXPLOITATION.includes(normalizeCategorieVehicule(v))
  );
}
function getChauffeursExploitation() {
  const fonctions = FONCTIONS_CHAUFFEURS_EXPLOITATION.map(normalizeFonctionString);
  return (Store.employes || []).filter((e) =>
    fonctions.includes(normalizeFonctionEmploye(e))
  );
}
function getAssistantsChauffeursExploitation() {
  const fonction = normalizeFonctionString(FONCTION_ASSISTANT_CHAUFFEUR);
  return (Store.employes || []).filter((e) =>
    normalizeFonctionEmploye(e) === fonction
  );
}
function buildExploitationAvailability() {
  const voyages = getVoyagesExploitationEnMission();
  const chauffeurSet = new Set();
  const assistantSet = new Set();
  const vehiculeSet = new Set();
  voyages.forEach((v) => {
    [v.chauffeur_nom, v.chauffeur_matricule].filter(Boolean).forEach((x) => chauffeurSet.add(String(x).trim().toLowerCase()));
    [v.assistant_nom, v.assistant_matricule].filter(Boolean).forEach((x) => assistantSet.add(String(x).trim().toLowerCase()));
    [v.vehicule_immatriculation, v.vehicule_identifiant].filter(Boolean).forEach((x) => vehiculeSet.add(String(x).trim().toLowerCase()));
  });
  const chauffeurs = getChauffeursExploitation();
  const assistants = getAssistantsChauffeursExploitation();
  const vehicules = getVehiculesExploitation();
  const chauffeursDispo = chauffeurs.filter((e) => !isEmployeInMission(e, chauffeurSet));
  const assistantsDispo = assistants.filter((e) => !isEmployeInMission(e, assistantSet));
  const vehiculesDispo = vehicules.filter((v) => !isVehiculeInMission(v, vehiculeSet));
  return {
    voyages, chauffeurSet, assistantSet, vehiculeSet, chauffeurs, assistants, vehicules,
    chauffeursDispo, assistantsDispo, vehiculesDispo,
    // Alias rétrocompatibles (dashboard / modales) : "camions" recouvre
    // désormais l'ensemble des véhicules d'exploitation (TRACTEUR+BENNE+ENGIN).
    camions: vehicules,
    camionsDispo: vehiculesDispo
  };
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Règle métier unique "Montant Voyages" (Dashboard + module Voyage) :
 *   MONTANT VOYAGES = somme des montants (`montant_voyage`) de TOUS les
 *   voyages de la période courante, EXCEPTÉ ceux dont le statut est
 *   ANNULEE. Tous les autres statuts (TERMINE, EN COURS, ENREGISTRE,
 *   BRIEFE, VALIDE…) sont inclus.
 * Cette fonction est la source de vérité utilisée par
 * computeMontantVoyagesMetier() (Dashboard et module Voyage) ainsi que
 * par le drill-down KPI "Voyages concernés".
 * ══════════════════════════════════════════════════════════════════
 */
function isVoyageStatutAnnulee(voyage) {
  return normalizeExploitationStatus(voyage?.statut) === "ANNULEE";
}
function isVoyageMontantEligible(voyage) {
  return !isVoyageStatutAnnulee(voyage);
}
function getVoyagesMontantEligibles(rows = getAllVoyages()) {
  return (rows || []).filter(isVoyageMontantEligible);
}
function computeMontantVoyagesMetier(rows = getAllVoyages()) {
  return getVoyagesMontantEligibles(rows).reduce((sum, v) => sum + parseAmount(v.montant_voyage || v.montant), 0);
}

/* Carburation : consommation = litres réellement distribués, jamais un
 * compteur/index de pompe. Cette liste est la source unique du KPI et du
 * détail cliquable. */
function getRavitaillementsCarburationExecutes() {
  return (Store.data.carburation || []).filter(isDossierCarburationExecutee);
}

function getVolumeRavitaillementDistribue(dossier) {
  const paths = [
    "quantite_distribuee", "quantiteDistribuee", "volume_distribue", "volumeDistribue",
    "Execution.quantite_distribuee", "Execution.quantiteDistribuee", "Execution.volume_distribue", "Execution.volumeDistribue", "Execution.quantite",
    "carburation.quantite_distribuee", "carburation.quantiteDistribuee", "carburation.volume_distribue", "carburation.volumeDistribue",
    "carburation.Execution.quantite_distribuee", "carburation.Execution.quantiteDistribuee", "carburation.Execution.volume_distribue", "carburation.Execution.volumeDistribue", "carburation.Execution.quantite",
    // FormSolution expose dans certains dossiers le volume confirmé dans
    // Demande.quantite après l'exécution ; ce repli n'est utilisé que si
    // aucun champ de distribution explicite n'est présent.
    "carburation.Demande.quantite", "Demande.quantite"
  ];
  for (const path of paths) {
    const value = getNestedValue(dossier, path);
    if (value === null || value === undefined || value === "") continue;
    const litres = parseAmount(value);
    if (Number.isFinite(litres) && litres >= 0) return litres;
  }
  return null;
}

function getRavitaillementsVolumesExecutes() {
  return getRavitaillementsCarburationExecutes()
    .map((dossier) => ({ dossier, litres: getVolumeRavitaillementDistribue(dossier) }))
    .filter(({ litres }) => litres !== null);
}

function getVolumeConsomme() {
  return getRavitaillementsVolumesExecutes().reduce((total, item) => total + item.litres, 0);
}

function computeCarbuStats() {
  const ravitaillements = getRavitaillementsVolumesExecutes();
  const total = ravitaillements.reduce((sum, item) => sum + item.litres, 0);
  const byVehicle = new Map();
  ravitaillements.forEach(({ dossier, litres }) => {
    const vehicle = dossier.vehicule_immatriculation || dossier.vehicule || getNestedValue(dossier, "carburation.vehicule") || "Non renseigné";
    byVehicle.set(vehicle, (byVehicle.get(vehicle) || 0) + litres);
  });
  const top = [...byVehicle.entries()].sort((a, b) => b[1] - a[1]);
  return {
    total,
    nbRavitaillements: ravitaillements.length,
    voyagesCarbures: ravitaillements.length,
    vehiculesRavitailles: byVehicle.size,
    moy: ravitaillements.length ? total / ravitaillements.length : null,
    consoMoyenne: ravitaillements.length ? total / ravitaillements.length : null,
    topLabels: top.slice(0, 5).map(([vehicle]) => vehicle),
    topValues: top.slice(0, 5).map(([, litres]) => litres),
    rows: ravitaillements
  };
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Statistiques Direction Générale — 7 nouvelles sections (module
 * Statistiques). Toutes les fonctions ci-dessous réutilisent
 * exclusivement les services déjà en place (Store.data déjà filtré par
 * période/droits de supervision via getAllVoyages()/Store.data.*,
 * parseAmount/formatMoney/formatNumber/formatPct, getChauffeurs(),
 * isCarburationDossierExecutee(), computeCoutEstimeCarburant()…) —
 * aucune nouvelle logique métier parallèle, aucun nouvel appel réseau.
 * ══════════════════════════════════════════════════════════════════
 */

/** Section 1 — Performance des logisticiens : classement par nombre de
 * voyages gérés. Champ `logisticien` déjà exposé sur les voyages (voir
 * VOYAGES_A_FACTURER_COLUMN_PRIORITY, tables.js). */
function computeLogisticienPerformance() {
  const voy = getAllVoyages();
  const map = {};
  voy.forEach((r) => {
    const l = (r.logisticien || "").trim();
    if (!l || l === "N/C") return;
    map[l] = (map[l] || 0) + 1;
  });
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .map(([logisticien, voyages], i) => ({ rang: i + 1, logisticien, voyages }));
}

/** Section 2 — Top chauffeurs : classement par nombre de voyages réalisés
 * (statistique simplifiée — ne calcule plus ni chiffre d'affaires, ni
 * coût carburant, ni marge). Même rapprochement chauffeur ↔ fiche
 * personnel (Store.employes) que les autres classements chauffeurs de ce
 * module (computeChauffeursUtilisation, computeTopChauffeurs). */
function computeChauffeursRentables() {
  const voy = getAllVoyages();
  const chauffeurs = getChauffeurs();
  const byChauffeur = {};

  voy.forEach((r) => {
    const c = (r.chauffeur_nom || r.chauffeur || "").trim();
    if (!c || c === "N/C") return;
    const match = chauffeurs.find((e) => {
      const nom = (e.nom || "").trim().toLowerCase();
      const prenom = (e.prenoms || "").trim().toLowerCase();
      const full = `${nom} ${prenom}`.trim();
      const cLower = c.toLowerCase();
      return cLower === nom || cLower === prenom || cLower === full;
    });
    const key = match ? match.matricule || c : c;
    if (!byChauffeur[key]) {
      byChauffeur[key] = {
        chauffeur: match ? `${match.nom || ""} ${match.prenoms || ""}`.trim() || c : c,
        matricule: (match && match.matricule) || "—",
        nbVoyages: 0
      };
    }
    byChauffeur[key].nbVoyages += 1;
  });

  return Object.values(byChauffeur)
    .sort((a, b) => b.nbVoyages - a.nbVoyages)
    .map((r, i) => ({ rang: i + 1, ...r }));
}

/**
 * Normalise une valeur en tableau — FormSolution peut renvoyer un seul
 * élément comme objet `{}` au lieu d'un tableau `[{}]` lorsqu'il n'y
 * a qu'une seule ligne de facture (point 7 du cahier des charges).
 */
function toArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Ensemble des identifiants de voyages apparaissant dans les
 * facturelignes[] des factures fournies — un voyage est "facturé" s'il
 * apparaît dans les FactureLignes d'une facture. Logique extraite ici
 * telle quelle depuis getVoyagesAFacturer() (apps.js, tableau "Voyages à
 * facturer") — seule source de vérité pour la notion de "voyage facturé"
 * dans toute l'application.
 *
 * CORRECTIF PRODUCTION — trois protections ajoutées :
 *   1) toArray() sur facturelignes : FormSolution peut renvoyer un objet
 *      unique (et non un tableau) lorsqu'il n'y a qu'une seule ligne ;
 *      appeler .forEach() sur un objet lèverait un TypeError.
 *   2) Lecture insensible à la casse du champ "identifiant" : le nom
 *      réel peut être identifiant / Identifiant / IDENTIFIANT selon la
 *      configuration FormSolution.
 *   3) Lecture insensible à la casse de la clé "facturelignes" elle-même
 *      (facturelignes / FactureLignes / Facturelignes).
 */
function getVoyagesFacturesSet(factures) {
  const set = new Set();
  (factures || []).forEach((facture) => {
    if (!facture || typeof facture !== "object") return;
    const lignes = toArray(facture.facturelignes || facture.FactureLignes || facture.FACTURELIGNES);
    lignes.forEach((ligne) => {
      if (!ligne || typeof ligne !== "object") return;
      const id = ligne.identifiant ?? ligne.Identifiant ?? ligne.IDENTIFIANT;
      if (id !== undefined && id !== null && id !== "") set.add(String(id).trim().toLowerCase());
    });
  });
  return set;
}

/** Section 3 — Performance des commerciaux : classement par nombre de
 * commandes gérées, + nombre de clients distincts confiés. Champ
 * `commercial` déjà exposé sur les commandes (voir
 * VOYAGES_A_FACTURER_COLUMN_PRIORITY / tables.js, même convention de
 * nommage). */
function computeCommerciauxPerformance() {
  const allCmd = Store.data.commandes || [];
  const map = {};
  allCmd.forEach((r) => {
    const c = (r.commercial || "").trim();
    if (!c || c === "N/C") return;
    if (!map[c]) map[c] = { count: 0, clients: new Set() };
    map[c].count += 1;
    const client = (r.client_nom || r.client || "").trim();
    if (client && client !== "N/C") map[c].clients.add(client);
  });
  return Object.entries(map)
    .sort((a, b) => b[1].count - a[1].count)
    .map(([commercial, v], i) => ({ rang: i + 1, commercial, commandes: v.count, clients: v.clients.size }));
}

/** Section 5 — Performance des gestionnaires : classement par nombre de
 * dossiers (commandes) gérés. Basé sur le champ `gestionnaire` déjà
 * exposé sur les commandes (visible dans la liste des commandes) —
 * respecte le filtre de période comme les autres statistiques. */
function computeGestionnairesPerformance() {
  const allCmd = Store.data.commandes || [];
  const map = {};
  allCmd.forEach((r) => {
    const g = (r.gestionnaire || "").trim();
    if (!g || g === "N/C") return;
    map[g] = (map[g] || 0) + 1;
  });
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .map(([gestionnaire, dossiers], i) => ({ rang: i + 1, gestionnaire, dossiers }));
}

/** Section 6 — Taux d'utilisation et rotation des chauffeurs. Basée sur la
 * fiche du personnel (Store.employes, fonction "chauffeur" — getChauffeurs())
 * afin d'inclure aussi les chauffeurs à 0 voyage sur la période, avec repli
 * sur un simple regroupement par nom si aucune fiche personnel n'est
 * disponible (mêmes règles de rapprochement que computeTopChauffeurs). */
function computeChauffeursUtilisation() {
  const voy = getAllVoyages();
  const chauffeurs = getChauffeurs();
  const totalVoyages = voy.length;

  const counts = {};
  voy.forEach((r) => {
    const c = (r.chauffeur_nom || r.chauffeur || "").trim();
    if (!c || c === "N/C") return;
    counts[c] = (counts[c] || 0) + 1;
  });

  let base;
  if (chauffeurs.length) {
    base = chauffeurs.map((e) => {
      const nom = (e.nom || "").trim();
      const prenom = (e.prenoms || "").trim();
      const full = `${nom} ${prenom}`.trim();
      let n = 0;
      Object.entries(counts).forEach(([name, cnt]) => {
        const nameLower = name.trim().toLowerCase();
        if (
          nameLower === nom.toLowerCase() ||
          (prenom && nameLower === prenom.toLowerCase()) ||
          nameLower === full.toLowerCase()
        ) {
          n += cnt;
        }
      });
      return { chauffeur: full || nom || e.matricule || "—", matricule: e.matricule || "—", voyages: n };
    });
  } else {
    base = Object.entries(counts).map(([chauffeur, voyages]) => ({ chauffeur, matricule: "—", voyages }));
  }

  const sorted = base
    .slice()
    .sort((a, b) => b.voyages - a.voyages)
    .map((r, i) => ({
      rang: i + 1,
      ...r,
      pct: totalVoyages > 0 ? (r.voyages / totalVoyages) * 100 : 0
    }));

  return {
    rows: sorted,
    top10: sorted.slice(0, 10),
    bottom10: sorted.slice(-10).reverse(),
    jamaisUtilises: sorted.filter((r) => r.voyages === 0)
  };
}

/** Section 7 — Taux d'utilisation et rotation des véhicules. Même logique
 * que la Section 6, appliquée au parc (Store.vehicules). */
function computeVehiculesUtilisation() {
  const voy = getAllVoyages();
  const vehicules = Store.vehicules || [];
  const totalVoyages = voy.length;

  const counts = {};
  voy.forEach((r) => {
    const v = (r.vehicule_immatriculation || r.vehicule || "").trim();
    if (!v || v === "N/C") return;
    counts[v] = (counts[v] || 0) + 1;
  });

  let base;
  if (vehicules.length) {
    base = vehicules.map((v) => {
      const immat = (v.immatriculation || "").trim();
      const ident = (v.identifiant || "").trim();
      const n = counts[immat] || counts[ident] || 0;
      return {
        vehicule: v.type || v.type_vehicule || immat || ident || "—",
        identifiant: ident || "—",
        immatriculation: immat || "—",
        voyages: n
      };
    });
  } else {
    base = Object.entries(counts).map(([immatriculation, voyages]) => ({
      vehicule: immatriculation,
      identifiant: "—",
      immatriculation,
      voyages
    }));
  }

  const sorted = base
    .slice()
    .sort((a, b) => b.voyages - a.voyages)
    .map((r, i) => ({
      rang: i + 1,
      ...r,
      pct: totalVoyages > 0 ? (r.voyages / totalVoyages) * 100 : 0
    }));

  return {
    rows: sorted,
    top10: sorted.slice(0, 10),
    bottom10: sorted.slice(-10).reverse(),
    jamaisUtilises: sorted.filter((r) => r.voyages === 0)
  };
}
