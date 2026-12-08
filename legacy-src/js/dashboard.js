/**
 * JTrucks Monitor — Rendu Tableau de bord (données Store FormSolution)
 * Dom IDs inchangés vs prompt 1.
 */

function initDashboard() {
  initAppChips();
  initAppSummaryCards();
  const exploitationCard = document.getElementById("big-card-exploit");
  exploitationCard?.addEventListener("click", () => switchTab("exploitation"));
  exploitationCard?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      switchTab("exploitation");
    }
  });

  document.addEventListener("jtrucks:data-ready", () => {
    renderDashboardFromStore();
  });
}

function renderDashboardFromStore() {
  renderBigCards();
  renderAppSummaryCards();
  renderDashboardCharts();
  renderActivityFromStore();
  renderVoyagesTableFromStore();
  // Carte : aucune position GPS dans les vues → overlay vide
}

/**
 * Structure fixe des 6 cartes applicatives (onglet, icône, titre, libellés
 * des indicateurs), partagée par le rendu (renderAppSummaryCards) et par le
 * skeleton du 1er chargement (appSummarySkeletonHtml) : seules les valeurs
 * changent. L'ordre des libellés est celui des valeurs calculées au rendu.
 */
const APP_SUMMARY_CARDS = [
  { tab: "commande", source: "Commande", icon: "bi-bag-check", variant: "commande", title: "Commandes", labels: ["Montant commandes", "Commandes totales", "Commandes validées"] },
  { tab: "voyage", source: "Voyage", icon: "bi-signpost-2", variant: "voyage", title: "Voyages", labels: ["Montant Voyages", "Voyages", "Chauffeurs / Véhicules mobilisés"] },
  { tab: "caisse", source: "Caisse", icon: "bi-safe", variant: "caisse", title: "Caisse", labels: ["Encaissements", "Décaissements", "Opérations"] },
  { tab: "carburation", source: "Carburation", icon: "bi-fuel-pump", variant: "carburation", title: "Carburation", labels: ["Volume Consommé", "Nombre de voyages carburés"] },
  { tab: "guerite", source: "Guérite", icon: "bi-door-open", variant: "guerite", title: "Guérite", labels: ["Sorties", "Entrées"] },
  { tab: "facturation", source: "Facturation", icon: "bi-receipt", variant: "facturation", title: "Facturation", labels: ["Factures établies", "Factures émises", "Factures payées"] }
];

/** Carte applicative ; sans `values`, carte « fantôme » du skeleton (valeurs en barres, non cliquable). */
function appSummaryCardHtml(card, values) {
  const skeleton = !values;
  const skelWidths = ["6.5rem", "3.5rem", "5rem"];
  const attrs = skeleton
    ? 'data-skel-node aria-hidden="true"'
    : `data-tab="${card.tab}" role="button" tabindex="0" aria-label="Ouvrir la section ${card.title}"`;
  return `
    <div class="app-summary-card ${skeleton ? "skel-card" : "fade-in-up"}" ${attrs}>
      <div class="app-summary-card__header">
        <div class="app-summary-card__icon ${card.variant}"><i class="bi ${card.icon}"></i></div>
        <div class="app-summary-card__title">${card.title}</div>
        <i class="bi bi-chevron-right app-summary-card__chevron"></i>
      </div>
      <div class="app-summary-card__metrics">
        ${card.labels
          .map(
            (label, i) => `
        <div class="app-summary-card__metric">
          <span class="app-summary-card__metric-label">${label}</span>
          <span class="app-summary-card__metric-value font-mono">${
            skeleton ? `<span class="skel skel-text" style="width:${skelWidths[i % skelWidths.length]}"></span>` : values[i]
          }</span>
        </div>`
          )
          .join("")}
      </div>
    </div>`;
}

function appSummarySkeletonHtml() {
  return APP_SUMMARY_CARDS.map((card) => appSummaryCardHtml(card, null)).join("");
}

/**
 * Refonte KPI — 6 cartes applicatives cliquables (Commandes, Caisse,
 * Voyages, Carburation, Facturation, Guérite). Chacune ouvre sa section via
 * switchTab (même fonction que le clic Sidebar). Aucune valeur n'est
 * recalculée via un nouvel appel API : tout provient de Store.data déjà
 * chargé (mêmes agrégats que les pages Applications correspondantes).
 */
function renderAppSummaryCards() {
  const el = document.getElementById("app-summary-grid");
  if (!el) return;

  const cmd = Store.data.commandes || [];
  const allCmd = cmd;
  const fin = computeFinances();
  // Commandes validées = statut VALIDE ou DISPATCHEE (montant total + nombre).
  const validCount = countCommandesValideesOuDispatchees(allCmd);
  const validSum = sumMontantCommandesValideesOuDispatchees(allCmd);

  const caisse = Store.data.caisse || [];
  // Encaissements / Décaissements : réutilisation stricte de getCaisseTotals()
  // (même fonction, même source Store.data.caisse) que renderCaisse() sur la
  // page Application Caisse — aucun recalcul, valeurs garanties identiques.
  const { encaissements, decaissements } = getCaisseTotals();

  const voy = getAllVoyages();
  // Bloc 4 — Montant Voyages : même logique que la page Application Voyage
  // (somme des montants de tous les voyages de la période, sauf statut ANNULEE).
  const montantVoyages = computeMontantVoyagesMetier(voy);
  // Point 5 : remplace l'ancien indicateur "Recettes" — même logique de
  // dénombrement distinct que la page Application Voyage (renderVoyageApp).
  const chauffMobilises = new Set(
    voy.map((r) => r.chauffeur_matricule || r.chauffeur_nom || "").filter(Boolean)
  ).size;
  const vehMobilises = new Set(
    voy.map((r) => r.vehicule_immatriculation || r.vehicule || "").filter(Boolean)
  ).size;

  const carbu = computeCarbuStats();

  const fact = Store.data.factures || [];
  const facturesEmises = fact.length;
  const facturesPayees = countFacturesPayeesReel(fact);
  const montantTtcFacture = sumMontantTtc(fact);

  const gue = computeGueriteStats();

  // Valeurs dans l'ordre des libellés de APP_SUMMARY_CARDS.
  const values = {
    commande: [
      formatMoney(fin.caPrevisionnel) ?? "—",
      formatNumber(allCmd.length) ?? "—",
      `${formatMoney(validSum) ?? "—"} / ${formatNumber(validCount) ?? "—"}`
    ],
    voyage: [
      formatMoney(montantVoyages) ?? "—",
      formatNumber(voy.length) ?? "—",
      `${formatNumber(chauffMobilises)} / ${formatNumber(vehMobilises)}`
    ],
    caisse: [
      formatMoney(encaissements) ?? "—",
      formatMoney(decaissements) ?? "—",
      formatNumber(countCaisseOperationsExecutees(caisse)) ?? "—"
    ],
    carburation: [formatLitres(carbu.total) ?? "—", formatNumber(carbu.voyagesCarbures) ?? "—"],
    guerite: [
      gue.sorties === null ? "—" : formatNumber(gue.sorties),
      gue.entrees === null ? "—" : formatNumber(gue.entrees)
    ],
    facturation: [
      formatMoney(montantTtcFacture) ?? "—",
      formatNumber(facturesEmises) ?? "—",
      formatNumber(facturesPayees) ?? "—"
    ]
  };

  // Module en échec au dernier chargement : « — » plutôt que des zéros trompeurs.
  const failed = Store.error ? [] : Store.failedViews || [];
  el.innerHTML = APP_SUMMARY_CARDS.map((card) =>
    appSummaryCardHtml(card, failed.includes(card.source) ? card.labels.map(() => "—") : values[card.tab])
  ).join("");
}

/**
 * Délégation d'événements sur le conteneur (survit aux re-rendus via
 * innerHTML) : réutilise switchTab, exactement comme le clic Sidebar.
 */
function initAppSummaryCards() {
  const grid = document.getElementById("app-summary-grid");
  if (!grid) return;

  grid.addEventListener("click", (e) => {
    const card = e.target.closest(".app-summary-card[data-tab]");
    if (card) switchTab(card.dataset.tab);
  });

  grid.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest(".app-summary-card[data-tab]");
    if (!card) return;
    e.preventDefault();
    switchTab(card.dataset.tab);
  });
}

function renderBigCards() {
  const fin = computeFinances();
  // Modification 1 : la carte Finance ("Montant Commandes") affiche le CA
  // Prévisionnel — montant total des commandes de la période filtrée —
  // et non plus une somme incluant les commandes terminées.
  const evo = computeCaPrevisionnelEvolution();
  const valEl = document.getElementById("big-ca-value");
  const trendEl = document.getElementById("big-ca-trend");

  if (valEl) {
    const txt = formatMoney(fin.caPrevisionnel);
    valEl.textContent = txt ?? "—";
    valEl.classList.toggle("kpi-na", !txt);
  }

  if (trendEl) {
    const dir = evo.evo >= 0 ? "up" : "down";
    const arrow = dir === "up" ? "bi-arrow-up-right" : "bi-arrow-down-right";
    trendEl.className = `trend ${dir}`;
    trendEl.innerHTML = `<i class="bi ${arrow}"></i> ${evo.evo > 0 ? "+" : ""}${evo.evo.toFixed(1)} % vs période préc.`;
  }

  const spark = seriesCaParJour(Store.data.commandes || [], 14);
  createSparkline(
    "sparkline-ca",
    spark.values.length ? spark.values : [0],
    CHART_COLORS.primary
  );

  const exploitation = buildExploitationAvailability();
  const fleetTotal = exploitation.camions.length;
  const chauffTotal = exploitation.chauffeurs.length;
  const assistTotal = exploitation.assistants.length;
  const flotte = { dispo: exploitation.camionsDispo.length, total: fleetTotal, pct: fleetTotal ? exploitation.camionsDispo.length / fleetTotal * 100 : 0 };
  const chauff = { dispo: exploitation.chauffeursDispo.length, total: chauffTotal, pct: chauffTotal ? exploitation.chauffeursDispo.length / chauffTotal * 100 : 0 };
  const assist = { dispo: exploitation.assistantsDispo.length, total: assistTotal, pct: assistTotal ? exploitation.assistantsDispo.length / assistTotal * 100 : 0 };

  setExploitBar("exploit-camions", {
    dispo: flotte.dispo,
    total: flotte.total,
    pct: flotte.pct
  });
  setExploitBar("exploit-chauffeurs", {
    dispo: chauff.dispo,
    total: chauff.total,
    pct: chauff.pct
  });
  setExploitBar("exploit-assistants", {
    dispo: assist.dispo,
    total: assist.total,
    pct: assist.pct
  });
}

function setExploitBar(prefix, data) {
  const count = document.getElementById(`${prefix}-count`);
  const bar = document.getElementById(`${prefix}-bar`);
  if (count) {
    if (!data.total && data.total !== 0) {
      count.textContent = "—";
      count.classList.add("kpi-na");
    } else {
      count.textContent = `${data.dispo} / ${data.total}`;
      count.classList.remove("kpi-na");
    }
  }
  if (bar) bar.style.width = `${data.pct || 0}%`;
}

function renderDashboardCharts() {
  const allCmd = Store.data.commandes || [];

  /* Point 5 — Histogramme (au lieu d'une courbe) de l'évolution du montant
     des commandes sur la période sélectionnée. Même agrégation que
     l'onglet Commande (montant sur l'ensemble commandes + commandes
     terminées), mais l'axe et les données suivent EXACTEMENT la période du
     filtre global (seriesParPeriode, pilotée par PeriodState) : une barre par
     jour calendaire de la période (7 → 7, 30 → 30, personnalisé → la plage
     exacte), regroupée par mois au-delà de 62 jours. */
  const periodLabel = getChartPeriodLabel();
  const caSubtitle = document.getElementById("subtitle-ca-evolution");
  if (caSubtitle) caSubtitle.textContent = `${periodLabel} · millions FCFA`;
  const voySubtitle = document.getElementById("subtitle-voyages");
  if (voySubtitle) voySubtitle.textContent = periodLabel;

  const cmdSeries = seriesParPeriode(
    allCmd,
    (r) => r.lastUpdate || r.date_commande || "",
    (acc, r) => (acc || 0) + parseAmount(r.montant)
  );
  createBarChart(
    "chart-ca-evolution",
    cmdSeries.labels.length ? cmdSeries.labels : ["—"],
    [
      barDataset(
        "Montant Commandes (FCFA)",
        cmdSeries.values.length ? cmdSeries.values : [0],
        CHART_COLORS.primary
      )
    ],
    { plugins: { legend: { display: false } } }
  );

  const voySeries = seriesParPeriode(
    getAllVoyages(),
    (r) => r.lastUpdate || r.date_depart_effectif || r.date_depart || "",
    (acc) => (acc || 0) + 1
  );
  createLineChart(
    "chart-voyages",
    voySeries.labels.length ? voySeries.labels : ["—"],
    [
      lineDataset(
        "Voyages",
        voySeries.values.length ? voySeries.values : [0],
        CHART_COLORS.info,
        true
      )
    ]
  );

  const wf = countByStatut([...allCmd, ...getAllVoyages()]);
  createDoughnutChart(
    "chart-workflow",
    wf.labels.length ? wf.labels : ["Aucune donnée"],
    wf.values.length ? wf.values : [1]
  );

  const hourly = seriesHourly();
  createBarChart(
    "chart-hourly",
    hourly.labels,
    [barDataset("Activités", hourly.values, CHART_COLORS.primary)],
    { plugins: { legend: { display: false } } }
  );

  const voyStat = countByStatut(getAllVoyages());
  // Libellé métier demandé pour le graphique uniquement : les données et
  // la logique de regroupement restent strictement inchangées.
  voyStat.labels = voyStat.labels.map((label) =>
    String(label).toUpperCase() === "TERMINE" || String(label).toUpperCase() === "TERMINÉ" ? "CLÔTURÉ" : label
  );
  createBarChart(
    "chart-voyage-status",
    voyStat.labels.length ? voyStat.labels : ["—"],
    [
      barDataset(
        "Nombre",
        voyStat.values.length ? voyStat.values : [0],
        // VALIDÉ est vert clair ; CLÔTURÉ (ancien TERMINE) vert foncé.
        voyStat.labels.map((label) => String(label).toUpperCase().includes("CLOTUR") || String(label).toUpperCase().includes("CLÔTUR") ? "#166534" : "#86efac")
      )
    ],
    { plugins: { legend: { display: false } } }
  );

  const fin = computeFinances();
  createBarChart(
    "chart-flux",
    ["Encaissements", "Décaissements", "Facturation"],
    [
      barDataset(
        "Montant (FCFA)",
        [fin.encaissements, fin.decaissements, fin.factTTC],
        CHART_COLORS.success
      )
    ],
    { plugins: { legend: { display: false } } }
  );

}

function renderActivityFromStore() {
  const tl = document.getElementById("activity-timeline");
  if (!tl) return;
  const items = buildRecentActivity();
  if (!items.length) {
    tl.innerHTML = `<div class="empty-state"><i class="bi bi-activity"></i><p>Aucune activité récente</p></div>`;
    return;
  }
  tl.innerHTML = items
    .map(
      (a) => `
    <div class="timeline__item">
      <span class="timeline__dot ${a.color}"></span>
      <div class="timeline__time">${a.time}</div>
      <div class="timeline__text">${a.text}</div>
    </div>`
    )
    .join("");
}

function renderVoyagesTableFromStore() {
  const rows = sortDossiersRecents(getAllVoyages(), "voyages_periode").map((v) => ({
    ref: v.reference || v.numero_voyage || "—",
    camion: v.vehicule_immatriculation || v.vehicule || "—",
    chauffeur: v.chauffeur_nom || v.chauffeur || "—",
    assistant: v.assistant_nom || v.assistant || "—",
    trajet: [v.lieu_chargement, v.lieu_livraison].filter(Boolean).join(" → ") ||
      v.trajet ||
      "—",
    statut: v.statut || "—",
    depart: formatDate(v.date_depart_effectif || v.date_depart || v.lastUpdate) || "—"
  }));

  // Même principe que les modules : TOUS les voyages accessibles
  // (pagination 100/page), compteur = total, recherche + export CSV/PDF sur
  // le jeu complet filtré.
  initPaginatedDynamicTable({
    tbodyId: "tbody-voyages",
    searchInputId: "search-voyages",
    countId: "search-voyages-count",
    paginationId: "pagination-voyages",
    rows,
    columns: [
      { key: "statut", label: "Statut", type: "badge" },
      { key: "ref", label: "Numéro du voyage", type: "ref" },
      { key: "camion", label: "Camion" },
      { key: "chauffeur", label: "Chauffeur" },
      { key: "assistant", label: "Assistant" },
      { key: "trajet", label: "Trajet" },
      { key: "depart", label: "Départ", type: "mono" }
    ],
    pageSize: 100,
    csvBtnId: "btn-voyages-recents-csv",
    pdfBtnId: "btn-voyages-recents-pdf",
    title: "Voyages récents"
  });
}

function initAppChips() {
  document.querySelectorAll(".app-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".app-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
    });
    chip.addEventListener("dblclick", () => {
      const app = chip.dataset.app;
      if (app && app !== "toutes" && TAB_LABELS[app]) switchTab(app);
    });
  });
}
