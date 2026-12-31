/**
 * Chiffres de facturation du tableau de bord, calculés sur les factures du
 * Monitor (factures.js, /api/factures) : la facturation se fait dans le
 * Monitor, plus aucune vue FormSolution de factures n'est lue.
 *
 *   Store.data.factures_global : factures globales, d'avance et de solde
 *                                émises ou rejetées (toutes dates) ;
 *   Store.data.factures        : les mêmes, émises dans la période.
 *
 * Brouillons, pro-forma et avoirs n'y entrent pas. Montant = net à payer ;
 * payé / reste / échue viennent du suivi (paiements…).
 *
 * Utilisés par : onglet Facturation (KPI, graphique), tableau de bord
 * (carte Facturation, Finance, flux), dossiers récents, explorateur,
 * alertes (factures rejetées, échues ; lignes à facturer anciennes).
 */

/** Fraîcheur des factures relues à chaque chargement du tableau de bord. */
const FM_MAX_AGE_MS = 60 * 1000;

const FM_ETATS = { non_payee: "Non payée", partielle: "Partiellement payée", payee: "Payée", rejetee: "Rejetée" };

/** Colonnes des fenêtres de détail des KPI (valeurs déjà formatées, cf. fmDisplayRows). */
const FM_DRILLDOWN_COLUMNS = [
  { key: "reference", label: "Référence", type: "mono" },
  { key: "type", label: "Type" },
  { key: "client", label: "Client" },
  { key: "emission", label: "Émise le", type: "mono" },
  { key: "echeance", label: "Échéance", type: "mono" },
  { key: "montant", label: "Net à payer", type: "money" },
  { key: "paye_txt", label: "Payé", type: "money" },
  { key: "reste_txt", label: "Reste à payer", type: "money" },
  { key: "etat", label: "État" }
];

function fmEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmDayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Ligne « plate » d'une facture suivie, ou null (brouillon, pro-forma, avoir). */
function fmRow(f) {
  const st = typeof fcEtatSuivi === "function" ? fcEtatSuivi(f) : null;
  if (!st) return null;
  const evs = typeof fcEvenements === "function" ? fcEvenements(f.id) : [];
  const last = evs.reduce((m, ev) => ((ev.created_at || ev.date || "") > m ? ev.created_at || ev.date : m), f.emittedAt || "");
  const emission = String(f.emittedAt || f.createdAt || "").slice(0, 10);
  return {
    id: f.id,
    reference: f.reference || "",
    type: f.type,
    client: f.client || "",
    code_client: f.codeClient || "",
    date_emission: emission,
    date_echeance: f.dateEcheance || "",
    net_a_payer: (f.totaux && f.totaux.net_a_payer) || 0,
    paye: st.paye,
    reste: st.etat === "rejetee" ? 0 : st.reste,
    _etat: st.etat,
    etat: [FM_ETATS[st.etat], st.echue ? "échue" : "", st.litige ? "en litige" : ""].filter(Boolean).join(", "),
    echue: st.echue,
    litige: st.litige,
    relances: st.relances,
    statut: f.statut,
    lastUpdate: last
  };
}

/** Recalcule Store.data.factures / factures_global à partir de FacturesState. */
function fmSyncStore() {
  if (!Store.data) Store.data = {};
  const all = ((typeof FacturesState !== "undefined" && FacturesState.factures) || []).map(fmRow).filter(Boolean);
  const range = typeof getPeriodRange === "function" ? getPeriodRange() : null;
  const from = range ? fmDayKey(range.from) : "";
  const to = range ? fmDayKey(range.to) : "";
  const tag = (r) => ({ ...r, _module: "Facturation", _source: "factures" });
  Store.data.factures_global = all.map(tag);
  Store.data.factures = all.filter((r) => !range || (r.date_emission >= from && r.date_emission <= to)).map(tag);
}

/**
 * Charge (ou relit si elles datent de plus d'une minute) les factures du
 * Monitor, puis remplit le Store. Rejette si elles sont illisibles : le
 * module Facturation est alors signalé en échec (blocs « — »).
 */
async function fmLoadForStore() {
  const s = FacturesState;
  await loadFactures(!s.loaded || Date.now() - (s.loadedAt || 0) > FM_MAX_AGE_MS);
  if (!s.loaded) throw new Error(s.error || "Factures du Monitor illisibles.");
  return true;
}

/**
 * Après une action dans le panneau Facturation (émission, paiement…) :
 * mêmes chiffres partout sans recharger toutes les vues.
 */
function fmRefreshViews() {
  if (!Store.data || Store.loading) return;
  fmSyncStore();
  for (const fn of ["renderFacturation", "renderAppSummaryCards", "renderDashboardCharts", "renderBigCards", "renderActivityFromStore", "recomputeAlerts", "renderExplorer"]) {
    if (typeof window[fn] === "function") {
      try {
        window[fn]();
      } catch (e) {
        console.warn(`[factures-metrics] ${fn} :`, e);
      }
    }
  }
}

/** Valeurs affichées (formatées, échappées) des fenêtres de détail. */
function fmDisplayRows(rows) {
  return (rows || []).map((r) => ({
    ...r,
    reference: fmEsc(r.reference),
    type: fmEsc(r.type),
    client: fmEsc(r.client),
    emission: formatDate(r.date_emission) || "—",
    echeance: formatDate(r.date_echeance) || "—",
    montant: formatMoney(r.net_a_payer, false) || "0",
    paye_txt: formatMoney(r.paye, false) || "0",
    reste_txt: formatMoney(r.reste, false) || "0",
    etat: fmEsc(r.etat)
  }));
}

/** KPI de l'onglet Facturation et de la carte du tableau de bord. */
function fmKpis(rows) {
  const list = rows || [];
  const sum = (arr, k) => arr.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  const emises = list.filter((r) => r._etat !== "rejetee");
  const payees = emises.filter((r) => r._etat === "payee");
  const avecPaiement = emises.filter((r) => r.paye > 0);
  const aEncaisser = emises.filter((r) => r.reste > 0);
  const echues = aEncaisser.filter((r) => r.echue);
  return {
    emises: { rows: fmDisplayRows(emises), montant: sum(emises, "net_a_payer") },
    payees: { rows: fmDisplayRows(payees), montant: sum(payees, "net_a_payer") },
    paye: { rows: fmDisplayRows(avecPaiement), montant: sum(emises, "paye") },
    reste: { rows: fmDisplayRows(aEncaisser), montant: sum(aEncaisser, "reste") },
    echues: { rows: fmDisplayRows(echues), montant: sum(echues, "reste") },
    rejetees: list.filter((r) => r._etat === "rejetee")
  };
}
