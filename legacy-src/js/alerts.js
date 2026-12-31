/**
 * Onglet « Alertes et Incidents » (menu Supervision).
 *
 * Les alertes sont CALCULÉES automatiquement à partir des données déjà chargées
 * depuis FormSolution (aucune vue d'incidents n'existe côté FormSolution).
 * Elles sont recalculées à chaque chargement (jtrucks:data-ready).
 *
 * Périmètre des données :
 *   - Voyages en cours, ressources : état ACTUEL (vues sans filtre de période)
 *   - Factures et lignes à facturer : factures du Monitor (toutes dates)
 *   - Commandes, caisse, guérite              : période sélectionnée
 *
 * Seuils : voir ALERT_THRESHOLDS ci-dessous (à ajuster avec les équipes).
 * Le tableau est paginé comme les autres (25 / 50 / 100 lignes).
 */

const ALERT_THRESHOLDS = {
  // Voyage parti mais sans retour/livraison enregistrés (heures depuis le départ)
  voyageSansRetourH: { warning: 48, danger: 96 },
  // Ligne à facturer en attente (jours depuis la plus ancienne ligne du client)
  lignesAFacturerJ: { warning: 7, danger: 30 },
  // Facture échue non payée (jours après l'échéance) : critique au-delà de danger
  factureNonPayeeJ: { warning: 0, danger: 30 },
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
  facturation: { label: "Facturation", tab: "facturation", search: "fc-list-q" },
  commandes: { label: "Commandes", tab: "commande", search: "search-commande" },
  caisse: { label: "Caisse", tab: "caisse", search: "search-caisse" },
  guerite: { label: "Guérite", tab: "guerite", search: "search-guerite" },
  ressources: { label: "Ressources", tab: "exploitation", search: "" }
};

const ALERTS_PAGE_SIZE_DEFAULT = 25;

const AlertsState = {
  all: [], // toutes les alertes calculées
  page: 1,
  filter: { severity: "all", type: "all" }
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

/**
 * Lignes à facturer (jtrucks_facture) qui attendent depuis longtemps : une
 * alerte par client, d'après sa ligne la plus ancienne (résumé des lignes à
 * facturer du panneau Facturation, factures.js).
 */
function alertRuleLignesAFacturer(out, now) {
  const T = ALERT_THRESHOLDS.lignesAFacturerJ;
  const resume = (typeof FacturesState !== "undefined" && FacturesState.resume) || [];
  resume.forEach((g) => {
    const libres = (g.lignes || 0) - (g.bloquees || 0);
    if (libres <= 0 || !g.du) return;
    const base = new Date(`${g.du}T00:00:00`).getTime();
    if (!Number.isFinite(base)) return;
    const days = (now - base) / 86400000;
    const sev = alertSeverityFor(days, T);
    if (!sev) return;
    out.push({
      ...makeAlert("lignes_a_facturer", "facturation", sev, `Lignes à facturer depuis ${Math.floor(days)} j`, g.nom, `${libres} ligne(s)${g.connu ? "" : " · client divers"}`, base),
      search: "fc-resume-q"
    });
  });
}

/** Factures du Monitor (factures-metrics.js) : rejetées, et échues non payées. */
function alertRuleFactures(out, now) {
  const T = ALERT_THRESHOLDS.factureNonPayeeJ;
  ((Store.data && Store.data.factures_global) || []).forEach((f) => {
    if (!f || typeof f !== "object") return;
    const ref = f.reference;
    const since = f.date_emission ? new Date(`${f.date_emission}T00:00:00`).getTime() : null;
    if (f._etat === "rejetee") {
      out.push(makeAlert("facture_refusee", "facturation", "danger", "Facture rejetée", ref, f.client, since));
      return;
    }
    if (!f.echue || !(f.reste > 0) || !f.date_echeance) return;
    const ech = new Date(`${f.date_echeance}T00:00:00`).getTime();
    const days = (now - ech) / 86400000;
    // Échue : au moins « avertissement » ; critique après le seuil.
    const sev = alertSeverityFor(days, T) || "warning";
    out.push(makeAlert("facture_non_payee", "facturation", sev, `Facture échue non payée depuis ${Math.max(1, Math.floor(days))} j`, ref, `${f.client} · reste ${formatMoney(f.reste) || ""}`, ech));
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
  [alertRuleVoyagesSansRetour, alertRuleLignesAFacturer, alertRuleFactures, alertRuleCommandes, alertRuleCaisse, alertRuleGuerite, alertRuleRessources].forEach((rule) => {
    try { rule(out, nowMs); } catch (e) { console.warn(`Règle d'alerte ignorée (${rule.name}) :`, e.message); }
  });
  return out.sort(
    (a, b) =>
      ALERT_SEVERITIES[b.severity].rank - ALERT_SEVERITIES[a.severity].rank ||
      (a.since || Infinity) - (b.since || Infinity) ||
      a.title.localeCompare(b.title, "fr")
  );
}

// ───────────────── Affichage ─────────────────
/** Alertes correspondant aux filtres affichés (TOUTES les pages). */
function visibleAlerts({ ignoreSeverity = false, ignoreType = false } = {}) {
  const f = AlertsState.filter;
  const q = alertNorm((document.getElementById("search-alertes") || {}).value || "").trim();
  return AlertsState.all.filter((a) => {
    if (!ignoreSeverity && f.severity !== "all" && a.severity !== f.severity) return false;
    if (!ignoreType && f.type !== "all" && a.type !== f.type) return false;
    if (q && !alertNorm(`${a.title} ${a.ref} ${a.detail} ${ALERT_TYPES[a.type].label}`).includes(q)) return false;
    return true;
  });
}

function renderAlertRow(a, nowMs) {
  const sev = ALERT_SEVERITIES[a.severity];
  const since = a.since ? new Date(a.since).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
  return `<tr class="alert-row" data-alert-id="${alertEsc(a.id)}">
    <td><span class="sev-pill sev-pill--${a.severity}"><i class="bi ${sev.icon}" aria-hidden="true"></i>${sev.label}</span></td>
    <td>${alertEsc(ALERT_TYPES[a.type].label)}</td>
    <td>${alertEsc(a.title)}</td>
    <td class="mono">${alertEsc(a.ref)}</td>
    <td>${alertEsc(a.detail) || "—"}</td>
    <td${since ? ` title="${alertEsc(since)}"` : ""}>${alertEsc(alertAgeText(a.since, nowMs))}</td>
    <td class="alert-actions">
      <button type="button" class="alert-btn" data-alert-open aria-label="Ouvrir l'élément concerné" title="Ouvrir"><i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></button>
    </td></tr>`;
}

function renderAlerts() {
  const tbody = document.getElementById("tbody-alertes");
  if (!tbody) return;
  const nowMs = Date.now();
  const count = (sev) => AlertsState.all.filter((a) => a.severity === sev).length;

  // Compteurs
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("alertes-kpi-danger", count("danger"));
  set("alertes-kpi-warning", count("warning"));
  set("alertes-kpi-total", AlertsState.all.length);

  // Pastille du menu : nombre d'alertes (critiques + avertissements)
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

  // Tableau paginé (mêmes éléments que les autres tableaux : compteur, taille de page, précédent/suivant)
  const rows = visibleAlerts();
  const size = ColumnManager.pageSize(ALERTS_PAGE_SIZE_DEFAULT);
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  AlertsState.page = Math.min(Math.max(1, AlertsState.page), totalPages);
  if (!rows.length) {
    const none = AlertsState.all.length === 0;
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state alert-empty">
      <i class="bi ${none ? "bi-shield-check" : "bi-funnel"}" aria-hidden="true"></i>
      <strong>${none ? "Aucune alerte : tout est en ordre" : "Aucune alerte ne correspond à ces filtres"}</strong>
      <span>${none ? "Les anomalies détectées apparaîtront ici automatiquement." : "Modifiez les filtres pour voir d'autres alertes."}</span></div></td></tr>`;
  } else {
    const start = (AlertsState.page - 1) * size;
    tbody.innerHTML = rows.slice(start, start + size).map((a) => renderAlertRow(a, nowMs)).join("");
  }
  renderPaginationNav("pagination-alertes", AlertsState.page, totalPages, rows.length, (p) => {
    AlertsState.page = p;
    renderAlerts();
  }, {
    value: size,
    onChange: (n) => {
      ColumnManager.setPageSize(n);
      AlertsState.page = 1;
      renderAlerts();
    }
  });
  const countEl = document.getElementById("search-alertes-count");
  if (countEl) countEl.textContent = rows.length ? `${formatNumber(rows.length)} alerte${rows.length > 1 ? "s" : ""}` : "";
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

const ALERT_EXPORT_HEADERS = ["Gravité", "Type", "Alerte", "Référence", "Détail", "Depuis"];

function alertExportRow(a) {
  return [ALERT_SEVERITIES[a.severity].label, ALERT_TYPES[a.type].label, a.title, a.ref, a.detail || "—", alertAgeText(a.since)];
}

/** Export CSV/PDF : toutes les alertes du filtre affiché (toutes pages), ou la page affichée au choix. */
function exportAlerts(format) {
  const rows = visibleAlerts();
  if (!rows.length) {
    notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }
  const size = ColumnManager.pageSize(ALERTS_PAGE_SIZE_DEFAULT);
  const start = (AlertsState.page - 1) * size;
  const scope = { pageRows: rows.slice(start, start + size).map(alertExportRow), noPeriod: true };
  const data = rows.map(alertExportRow);
  if (format === "csv") return openCsvFieldsModal(ALERT_EXPORT_HEADERS, data, "Alertes et incidents", "tbody-alertes", scope);

  const f = AlertsState.filter;
  const q = ((document.getElementById("search-alertes") || {}).value || "").trim();
  const parts = [
    f.severity !== "all" ? `Gravité : ${ALERT_SEVERITIES[f.severity].label}` : "Gravité : toutes",
    f.type !== "all" ? `Type : ${ALERT_TYPES[f.type].label}` : "Type : tous",
    q ? `Recherche : "${q}"` : "Recherche : aucune",
    `${rows.length} alerte${rows.length > 1 ? "s" : ""} exportée${rows.length > 1 ? "s" : ""}`
  ];
  openPdfFieldsModal(ALERT_EXPORT_HEADERS, data, "Alertes et incidents", parts.join("   •   "), "tbody-alertes", scope);
}

function initAlerts() {
  if (!document.getElementById("tbody-alertes")) return;
  // Le marquage « vue / non vue » des alertes a été supprimé : on efface ses anciennes données locales.
  try { ["jtm:alerts:seen:v1", "jtm:alerts:seen:v2"].forEach((k) => localStorage.removeItem(k)); } catch (_) { /* ignoré */ }
  document.addEventListener("jtrucks:data-ready", recomputeAlerts);

  document.querySelectorAll("[data-alert-sev]").forEach((b) =>
    b.addEventListener("click", () => { AlertsState.filter.severity = b.dataset.alertSev; AlertsState.page = 1; renderAlerts(); })
  );
  document.getElementById("alertes-type")?.addEventListener("change", (e) => { AlertsState.filter.type = e.target.value; AlertsState.page = 1; renderAlerts(); });
  document.getElementById("search-alertes")?.addEventListener("input", () => { AlertsState.page = 1; renderAlerts(); });
  document.getElementById("btn-alertes-csv")?.addEventListener("click", () => exportAlerts("csv"));
  document.getElementById("btn-alertes-pdf")?.addEventListener("click", () => exportAlerts("pdf"));
  document.getElementById("tbody-alertes")?.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-alert-id]");
    if (!tr) return;
    const a = AlertsState.all.find((x) => x.id === tr.dataset.alertId);
    if (!a) return;
    if (e.target.closest("[data-alert-open]")) openAlertTarget(a);
  });
  renderAlerts(); // état vide initial (avant le premier chargement)
}
