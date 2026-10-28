/**
 * Onglet « Alertes et Incidents » (menu Supervision).
 *
 * Les alertes sont CALCULÉES automatiquement à partir des données déjà chargées
 * depuis FormSolution (aucune vue d'incidents n'existe côté FormSolution).
 * Elles sont recalculées à chaque chargement (jtrucks:data-ready).
 *
 * Périmètre des données :
 *   - Voyages en cours, factures, ressources : état ACTUEL (vues sans filtre de période)
 *   - Commandes, caisse, guérite              : période sélectionnée
 *
 * Seuils : voir ALERT_THRESHOLDS ci-dessous (à ajuster avec les équipes).
 */

const ALERT_THRESHOLDS = {
  // Voyage parti mais sans retour/livraison enregistrés (heures depuis le départ)
  voyageSansRetourH: { warning: 48, danger: 96 },
  // Voyage terminé mais pas encore facturé (jours depuis la livraison/le retour)
  voyageAFacturerJ: { warning: 7, danger: 30 },
  // Facture émise mais pas encore payée (jours depuis la date de facture)
  factureNonPayeeJ: { warning: 30, danger: 60 },
  // Opération de caisse validée mais pas exécutée (jours depuis l'opération)
  caisseNonExecuteeJ: { warning: 2, danger: 5 },
  // Part de ressources disponibles (en %) en dessous de laquelle on alerte
  disponibilitePct: { warning: 30, danger: 15 },
  // Pas d'alerte de disponibilité si le parc compte moins de N ressources (évite le bruit)
  disponibiliteMinParc: 5
};

const ALERT_SEVERITIES = {
  danger: { label: "Critique", rank: 2, icon: "bi-exclamation-octagon-fill" },
  warning: { label: "Avertissement", rank: 1, icon: "bi-exclamation-triangle-fill" }
};

// Onglet et champ de recherche vers lesquels le bouton « Ouvrir » renvoie.
const ALERT_TYPES = {
  voyages: { label: "Voyages", tab: "voyage", search: "search-voyage" },
  facturation: { label: "Facturation", tab: "facturation", search: "search-facturation" },
  commandes: { label: "Commandes", tab: "commande", search: "search-commande" },
  caisse: { label: "Caisse", tab: "caisse", search: "search-caisse" },
  guerite: { label: "Guérite", tab: "guerite", search: "search-guerite" },
  ressources: { label: "Ressources", tab: "exploitation", search: "" }
};

const ALERTS_SEEN_KEY = "jtm:alerts:seen:v2";
const ALERTS_SEEN_MAX = 500; // nombre maximal d'alertes « vues » conservées
const ALERTS_SEEN_TTL_MS = 30 * 86400000; // une alerte « vue » est oubliée après 30 jours

const AlertsState = {
  all: [], // toutes les alertes calculées (vues ou non)
  seen: new Map(), // id -> date à laquelle l'alerte a été marquée comme vue
  filter: { severity: "all", type: "all", showSeen: false }
};

// ───────────────── Utilitaires ─────────────────
function alertEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function alertFirst(row, keys) {
  for (const k of keys) {
    const v = row && row[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

const alertNorm = (s) => (typeof stripAccents === "function" ? stripAccents(String(s || "")) : String(s || "")).toLowerCase();

/** Alerte selon un seuil à deux niveaux ; null si en dessous du premier seuil. */
function alertSeverityFor(value, levels) {
  if (value >= levels.danger) return "danger";
  if (value >= levels.warning) return "warning";
  return null;
}

function makeAlert(rule, type, severity, title, ref, detail, sinceMs) {
  const id = `${rule}:${ref || "-"}:${severity}`; // la gravité change -> nouvelle alerte (réapparaît même si « vue »)
  return { id, rule, type, severity, title, ref: ref || "—", detail: detail || "", since: sinceMs || null };
}

/** « 5 h » / « 3 j » à partir d'un timestamp. */
function alertAgeText(sinceMs, nowMs = Date.now()) {
  if (!sinceMs) return "—";
  const hours = Math.max(0, (nowMs - sinceMs) / 3600000);
  return typeof formatDureeAlerte === "function"
    ? formatDureeAlerte(hours)
    : hours <= 48 ? `${Math.floor(hours)}h` : `${Math.floor(hours / 24)} j`;
}

// ───────────────── Règles ─────────────────
function alertRuleVoyagesSansRetour(out, now) {
  const T = ALERT_THRESHOLDS.voyageSansRetourH;
  const date = new Date(now);
  getAllVoyagesTempsReel().forEach((v) => {
    if (isVoyageStatutAnnulee(v) || !isVoyageEnCours(v, date)) return;
    if (v.date_retour_effectif || v.date_livraison_effective) return;
    const depart = parseDateTimestamp(v.date_depart_effectif || v.date_chargement_effectif);
    if (depart === null) return;
    const hours = (now - depart) / 3600000;
    const sev = alertSeverityFor(hours, T);
    if (!sev) return;
    const ref = alertFirst(v, ["numero_voyage", "reference", "numero"]);
    const detail = [alertFirst(v, ["vehicule_immatriculation"]), alertFirst(v, ["chauffeur_nom"])].filter(Boolean).join(" · ");
    out.push(makeAlert("voyage_sans_retour", "voyages", sev, `Voyage sans retour depuis ${formatDureeAlerte(hours)}`, ref, detail, depart));
  });
}

function alertRuleVoyagesAFacturer(out, now) {
  const T = ALERT_THRESHOLDS.voyageAFacturerJ;
  const voyages = getAllVoyagesTempsReel().filter((v) => !isVoyageStatutAnnulee(v));
  getVoyagesAFacturer(voyages, (Store.data && Store.data.factures_global) || []).forEach((v) => {
    const base = firstValidTimestamp(v, ["date_livraison_effective", "date_retour_effectif", "date_depart_effectif"]);
    if (base === null) return;
    const days = (now - base) / 86400000;
    const sev = alertSeverityFor(days, T);
    if (!sev) return;
    const ref = alertFirst(v, ["numero_voyage", "reference"]);
    out.push({
      ...makeAlert("voyage_a_facturer", "voyages", sev, `Voyage terminé non facturé depuis ${Math.floor(days)} j`, ref, alertFirst(v, ["client_nom", "client"]), base),
      tab: "facturation",
      search: "search-voyages-a-facturer"
    });
  });
}

function alertRuleFactures(out, now) {
  const T = ALERT_THRESHOLDS.factureNonPayeeJ;
  ((Store.data && Store.data.factures_global) || []).forEach((f) => {
    const ref = alertFirst(f, ["numero_facture", "reference", "numero", "name"]);
    const client = alertFirst(f, ["client_nom", "client"]);
    const since = firstValidTimestamp(f, ["date_facture", "date"]);
    // Statut du dossier (statut/workflow) ET statut de paiement (statutFacture / statut_paiement)
    const statut = alertNorm(`${alertFirst(f, ["statut", "workflow"])} ${getStatutPaiementValue(f)}`);
    if (statut.includes("refus") || statut.includes("reject")) {
      out.push(makeAlert("facture_refusee", "facturation", "danger", "Facture refusée", ref, client, since));
      return;
    }
    if (since === null || !isFactureEnAttentePaiement(f)) return;
    const days = (now - since) / 86400000;
    const sev = alertSeverityFor(days, T);
    if (sev) out.push(makeAlert("facture_non_payee", "facturation", sev, `Facture non payée depuis ${Math.floor(days)} j`, ref, client, since));
  });
}

function alertRuleCommandes(out) {
  ((Store.data && Store.data.commandes) || []).forEach((c) => {
    const ref = alertFirst(c, ["numero_commande", "reference", "numero", "name"]);
    const client = alertFirst(c, ["client_nom", "client"]);
    const since = firstValidTimestamp(c, ["date_commande", "date"]);
    const statut = alertNorm(alertFirst(c, ["statut", "workflow"]));
    if (isCommandeStatutRejete(c)) out.push(makeAlert("commande_rejetee", "commandes", "warning", "Commande rejetée", ref, client, since));
    else if (statut.includes("corriger")) out.push(makeAlert("commande_a_corriger", "commandes", "warning", "Commande à corriger", ref, client, since));
  });
}

function alertRuleCaisse(out, now) {
  const T = ALERT_THRESHOLDS.caisseNonExecuteeJ;
  ((Store.data && Store.data.caisse) || []).forEach((r) => {
    const ref = alertFirst(r, ["numero_operation", "reference", "numero", "name"]);
    const since = firstValidTimestamp(r, ["dateOperation", "date_operation", "date"]);
    const detail = [alertFirst(r, ["type", "typeOperation"]), alertFirst(r, ["montant"])].filter(Boolean).join(" · ");
    if (normalizeStatutCaisse(r.statut).startsWith("REJET")) {
      out.push(makeAlert("caisse_rejetee", "caisse", "warning", "Opération de caisse rejetée", ref, detail, since));
    } else if (isCaisseValideeNonExecutee(r) && since !== null) {
      const days = (now - since) / 86400000;
      const sev = alertSeverityFor(days, T);
      if (sev) out.push(makeAlert("caisse_non_executee", "caisse", sev, `Opération validée non exécutée depuis ${Math.floor(days)} j`, ref, detail, since));
    }
  });
}

function alertRuleGuerite(out) {
  ((Store.data && Store.data.guerite) || []).forEach((r) => {
    const decision = alertNorm(alertFirst(r, ["decision_sortie", "decision", "statut"]));
    if (!decision.includes("refus") && !decision.includes("reject")) return;
    const ref = alertFirst(r, ["numero", "reference", "vehicule_immatriculation", "immatriculation", "name"]);
    const detail = [alertFirst(r, ["vehicule_immatriculation", "immatriculation"]), alertFirst(r, ["motif"])].filter(Boolean).join(" · ");
    out.push(makeAlert("sortie_refusee", "guerite", "warning", "Sortie refusée à la guérite", ref, detail, firstValidTimestamp(r, ["date_sortie"])));
  });
}

function alertRuleRessources(out) {
  const T = ALERT_THRESHOLDS.disponibilitePct;
  const a = buildExploitationAvailability();
  [
    { key: "vehicules", label: "des véhicules", total: a.vehicules.length, dispo: a.vehiculesDispo.length },
    { key: "chauffeurs", label: "des chauffeurs", total: a.chauffeurs.length, dispo: a.chauffeursDispo.length }
  ].forEach((r) => {
    if (r.total < ALERT_THRESHOLDS.disponibiliteMinParc) return;
    const pct = Math.round((r.dispo / r.total) * 100);
    const sev = pct <= T.danger ? "danger" : pct <= T.warning ? "warning" : null;
    if (sev) {
      out.push(makeAlert("disponibilite", "ressources", sev, `Disponibilité ${r.label} faible`, r.key === "vehicules" ? "Véhicules" : "Chauffeurs", `${r.dispo} disponible${r.dispo > 1 ? "s" : ""} sur ${r.total} (${pct} %)`, null));
    }
  });
}

function computeAlerts(nowMs = Date.now()) {
  const out = [];
  // Une règle qui échoue (donnée inattendue) ne doit jamais empêcher les autres.
  [alertRuleVoyagesSansRetour, alertRuleVoyagesAFacturer, alertRuleFactures, alertRuleCommandes, alertRuleCaisse, alertRuleGuerite, alertRuleRessources].forEach((rule) => {
    try { rule(out, nowMs); } catch (e) { console.warn(`Règle d'alerte ignorée (${rule.name}) :`, e.message); }
  });
  return out.sort(
    (a, b) =>
      ALERT_SEVERITIES[b.severity].rank - ALERT_SEVERITIES[a.severity].rank ||
      (a.since || Infinity) - (b.since || Infinity) ||
      a.title.localeCompare(b.title, "fr")
  );
}

// ───────────────── Alertes « vues » (mémorisées sur cet appareil) ─────────────────
// On NE supprime PAS une alerte « vue » parce qu'elle n'apparaît plus dans les données :
// un changement de période ou une vue momentanément indisponible la ferait réapparaître
// comme neuve. Elle expire seulement après ALERTS_SEEN_TTL_MS.
const isAlertSeen = (id) => AlertsState.seen.has(id);

function loadSeenAlerts() {
  AlertsState.seen = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(ALERTS_SEEN_KEY) || "{}");
    const limit = Date.now() - ALERTS_SEEN_TTL_MS;
    Object.entries(raw).forEach(([id, ts]) => { if (Number(ts) > limit) AlertsState.seen.set(id, Number(ts)); });
  } catch (_) { /* stockage illisible : on repart de zéro */ }
}

function saveSeenAlerts() {
  try {
    const entries = [...AlertsState.seen.entries()].sort((x, y) => x[1] - y[1]).slice(-ALERTS_SEEN_MAX);
    AlertsState.seen = new Map(entries);
    localStorage.setItem(ALERTS_SEEN_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (_) { /* stockage indisponible */ }
}

function setAlertSeen(id, seen) {
  if (seen) AlertsState.seen.set(id, Date.now()); else AlertsState.seen.delete(id);
}

// ───────────────── Affichage ─────────────────
function visibleAlerts({ ignoreSeverity = false, ignoreType = false } = {}) {
  const f = AlertsState.filter;
  const q = alertNorm((document.getElementById("search-alertes") || {}).value || "").trim();
  return AlertsState.all.filter((a) => {
    if (!f.showSeen && isAlertSeen(a.id)) return false;
    if (!ignoreSeverity && f.severity !== "all" && a.severity !== f.severity) return false;
    if (!ignoreType && f.type !== "all" && a.type !== f.type) return false;
    if (q && !alertNorm(`${a.title} ${a.ref} ${a.detail} ${ALERT_TYPES[a.type].label}`).includes(q)) return false;
    return true;
  });
}

function renderAlertRow(a, nowMs) {
  const sev = ALERT_SEVERITIES[a.severity];
  const seen = isAlertSeen(a.id);
  const since = a.since ? new Date(a.since).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
  return `<tr class="alert-row${seen ? " is-seen" : ""}" data-alert-id="${alertEsc(a.id)}">
    <td><span class="sev-pill sev-pill--${a.severity}"><i class="bi ${sev.icon}" aria-hidden="true"></i>${sev.label}</span></td>
    <td>${alertEsc(ALERT_TYPES[a.type].label)}</td>
    <td>${alertEsc(a.title)}</td>
    <td class="mono">${alertEsc(a.ref)}</td>
    <td>${alertEsc(a.detail) || "—"}</td>
    <td${since ? ` title="${alertEsc(since)}"` : ""}>${alertEsc(alertAgeText(a.since, nowMs))}</td>
    <td class="alert-actions">
      <button type="button" class="alert-btn" data-alert-open aria-label="Ouvrir l'élément concerné" title="Ouvrir"><i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></button>
      <button type="button" class="alert-btn" data-alert-seen aria-label="${seen ? "Marquer comme non vue" : "Marquer comme vue"}" title="${seen ? "Remettre dans les alertes" : "Marquer comme vue"}"><i class="bi ${seen ? "bi-arrow-counterclockwise" : "bi-check2"}" aria-hidden="true"></i></button>
    </td></tr>`;
}

function renderAlerts() {
  const tbody = document.getElementById("tbody-alertes");
  if (!tbody) return;
  const nowMs = Date.now();
  const unseen = AlertsState.all.filter((a) => !isAlertSeen(a.id));
  const count = (sev) => unseen.filter((a) => a.severity === sev).length;

  // Compteurs
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("alertes-kpi-danger", count("danger"));
  set("alertes-kpi-warning", count("warning"));
  set("alertes-kpi-seen", AlertsState.all.length - unseen.length);

  // Pastille du menu : alertes critiques + avertissements non vus
  const badge = document.getElementById("alerts-nav-badge");
  if (badge) {
    const total = count("danger") + count("warning");
    badge.hidden = total === 0;
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.classList.toggle("nav-badge--danger", count("danger") > 0);
    badge.setAttribute("aria-label", `${total} alerte${total > 1 ? "s" : ""} à traiter`);
  }

  // Filtres : pastilles de gravité et liste des types, avec leurs effectifs
  const bySev = visibleAlerts({ ignoreSeverity: true });
  const chip = (sev, n) => {
    const el = document.querySelector(`[data-alert-sev="${sev}"] .alert-chip__n`);
    if (el) el.textContent = n;
  };
  chip("all", bySev.length);
  chip("danger", bySev.filter((a) => a.severity === "danger").length);
  chip("warning", bySev.filter((a) => a.severity === "warning").length);
  document.querySelectorAll("[data-alert-sev]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.alertSev === AlertsState.filter.severity)));

  const typeSel = document.getElementById("alertes-type");
  if (typeSel) {
    const byType = visibleAlerts({ ignoreType: true });
    typeSel.innerHTML =
      `<option value="all">Tous les types (${byType.length})</option>` +
      Object.entries(ALERT_TYPES)
        .map(([k, t]) => {
          const n = byType.filter((a) => a.type === k).length;
          return n || AlertsState.filter.type === k ? `<option value="${k}">${alertEsc(t.label)} (${n})</option>` : "";
        })
        .join("");
    typeSel.value = [...typeSel.options].some((o) => o.value === AlertsState.filter.type) ? AlertsState.filter.type : "all";
    AlertsState.filter.type = typeSel.value;
  }

  // Tableau
  const rows = visibleAlerts();
  if (!rows.length) {
    const none = AlertsState.all.length === 0;
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state alert-empty">
      <i class="bi ${none ? "bi-shield-check" : "bi-funnel"}" aria-hidden="true"></i>
      <strong>${none ? "Aucune alerte : tout est en ordre" : "Aucune alerte ne correspond à ces filtres"}</strong>
      <span>${none ? "Les anomalies détectées apparaîtront ici automatiquement." : "Modifiez les filtres ou affichez les alertes déjà vues."}</span></div></td></tr>`;
  } else {
    tbody.innerHTML = rows.map((a) => renderAlertRow(a, nowMs)).join("");
  }
  const countEl = document.getElementById("search-alertes-count");
  if (countEl) countEl.textContent = rows.length ? `${rows.length} alerte${rows.length > 1 ? "s" : ""}` : "";
  const scope = document.getElementById("alertes-scope");
  if (scope) {
    scope.textContent = `Voyages, factures et ressources : état actuel · commandes, caisse et guérite : ${typeof currentPeriod !== "undefined" ? currentPeriod : "période sélectionnée"}`;
  }
}

function recomputeAlerts() {
  AlertsState.all = computeAlerts();
  renderAlerts();
}

// ───────────────── Actions ─────────────────
function toggleAlertSeen(id) {
  setAlertSeen(id, !isAlertSeen(id));
  saveSeenAlerts();
  renderAlerts();
}

/** Ouvre l'onglet concerné et filtre sa liste sur la référence de l'alerte. */
function openAlertTarget(a) {
  const target = ALERT_TYPES[a.type];
  const tab = a.tab || target.tab;
  const searchId = a.search !== undefined ? a.search : target.search;
  switchTab(tab);
  const input = searchId && document.getElementById(searchId);
  if (input && a.ref && a.ref !== "—") {
    input.value = a.ref;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function initAlerts() {
  if (!document.getElementById("tbody-alertes")) return;
  loadSeenAlerts();
  document.addEventListener("jtrucks:data-ready", recomputeAlerts);

  document.querySelectorAll("[data-alert-sev]").forEach((b) =>
    b.addEventListener("click", () => { AlertsState.filter.severity = b.dataset.alertSev; renderAlerts(); })
  );
  document.getElementById("alertes-type")?.addEventListener("change", (e) => { AlertsState.filter.type = e.target.value; renderAlerts(); });
  document.getElementById("alertes-show-seen")?.addEventListener("change", (e) => { AlertsState.filter.showSeen = e.target.checked; renderAlerts(); });
  document.getElementById("search-alertes")?.addEventListener("input", renderAlerts);
  document.getElementById("alertes-mark-all")?.addEventListener("click", () => {
    visibleAlerts().forEach((a) => setAlertSeen(a.id, true));
    saveSeenAlerts();
    renderAlerts();
  });
  document.getElementById("tbody-alertes")?.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-alert-id]");
    if (!tr) return;
    const a = AlertsState.all.find((x) => x.id === tr.dataset.alertId);
    if (!a) return;
    if (e.target.closest("[data-alert-open]")) openAlertTarget(a);
    else if (e.target.closest("[data-alert-seen]")) toggleAlertSeen(a.id);
  });
  renderAlerts(); // état vide initial (avant le premier chargement)
}
