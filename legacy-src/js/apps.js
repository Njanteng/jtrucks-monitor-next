/**
 * JTrucks Monitor — Stats, Rapports & onglets Applications
 * Réutilise le Store FormSolution (pas de nouveaux endpoints).
 */

function initStats() {
  document.addEventListener("jtrucks:data-ready", renderStatsFromStore);
  initStatDetailModal();
}

function initReports() {
  // Export CSV/PDF du Rapport — plus de système propre à ce module : le
  // tableau de l'Explorateur est rendu par initPaginatedDynamicTable()
  // (tables.js), qui gère lui-même pagination et exports CSV/PDF complets
  // via les boutons #btn-explorer-csv / #btn-explorer-pdf (index.html).
  bindExplorerFilters();
  document.addEventListener("jtrucks:data-ready", renderReportsFromStore);
}

function initApps() {
  initKpiDrilldown();
  document.addEventListener("jtrucks:data-ready", () => {
    renderFacturation();
    renderGuerite();
    renderCaisse();
    renderVoyageApp();
    renderCommande();
    renderAdministration();
    renderCarburation();
  });

  const priceInput = document.getElementById("carbu-prix-litre");
  if (priceInput) {
    priceInput.value = CarburationState.prixLitre || "";
    priceInput.addEventListener("input", () => {
      const v = parseAmount(priceInput.value);
      CarburationState.prixLitre = v > 0 ? v : null;
      localStorage.setItem("jtm-prix-litre", CarburationState.prixLitre || "");
      renderCarburation();
    });
  }
}

function onTabChange(tabId) {
}

/* ───────── Statistiques ───────── */

/**
 * Onglet Statistiques — simplifié pour ne conserver que les trois analyses
 * demandées : Top Clients, Top Chauffeurs, Top Véhicules. Pour chacune :
 * un tableau (renderTable, réutilisé) et un histogramme (createBarChart,
 * réutilisé), tous deux alimentés par les mêmes fonctions de calcul déjà
 * utilisées ailleurs (computeTopClients / computeTopChauffeurs /
 * computeTopVehicules) — aucun nouveau calcul, aucun autre KPI/graphique.
 * Les items calculés sont conservés dans StatsDG.lastData afin que la
 * modale d'agrandissement réutilise EXACTEMENT les mêmes données (jamais
 * recalculées entre le bloc et la modale).
 */
function renderStatsFromStore() {
  StatsDG.lastData.topClients = computeTopClients();
  StatsDG.lastData.topChauffeurs = computeTopChauffeurs();
  StatsDG.lastData.topVehicules = computeTopVehicules();
  renderTopStat("tbody-stat-clients", "chart-stat-clients", StatsDG.lastData.topClients, CHART_COLORS.primary);
  renderTopStat("tbody-stat-chauffeurs", "chart-stat-chauffeurs", StatsDG.lastData.topChauffeurs, CHART_COLORS.info);
  renderTopStat("tbody-stat-vehicules", "chart-stat-vehicules", StatsDG.lastData.topVehicules, CHART_COLORS.warning);
  renderStatsDirectionGenerale();
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Statistiques Direction Générale — 7 nouvelles sections. Chaque tableau
 * (Recherche + Tri + Pagination + Export CSV/PDF) est initialisé UNE
 * SEULE FOIS via initStatTable() (statistiques.js) — qui lie les
 * événements DOM et renvoie une fonction render() — puis cette fonction
 * render() est rappelée à chaque rafraîchissement des données
 * (jtrucks:data-ready, donc à chaque changement du filtre de période) :
 * ceci préserve l'état de recherche/tri/page en cours entre deux
 * rafraîchissements, au lieu de le réinitialiser à chaque fois.
 * Le graphique de chaque section utilise la MÊME donnée que le tableau
 * (recherche/tri non appliqués : classement complet, plafonné aux N
 * premières barres pour la lisibilité — jamais une valeur recalculée).
 */
const StatsDG = { renderers: null, lastData: {} };

/**
 * Colonnes des sections Statistiques — définies UNE SEULE FOIS ici et
 * partagées entre le bloc (initStatsDirectionGenerale) et la modale
 * d'agrandissement (StatDetail) afin que les deux affichent exactement
 * la même table (même tri, même formatage), sans duplication.
 */
const STAT_COLUMNS = {
  topClients: [
    { key: "name", label: "Client", type: "ref" },
    { key: "value", label: "Montant", type: "mono" }
  ],
  topChauffeurs: [
    { key: "name", label: "Chauffeur", type: "ref" },
    { key: "value", label: "Voyages", type: "mono" }
  ],
  topVehicules: [
    { key: "name", label: "Véhicule", type: "ref" },
    { key: "value", label: "Voyages", type: "mono" }
  ],
  logisticiens: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "logisticien", label: "Logisticien" },
    { key: "voyages", label: "Nombre de voyages gérés", type: "num", numeric: true }
  ],
  rentables: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "chauffeur", label: "Chauffeur" },
    { key: "matricule", label: "Matricule", type: "mono" },
    { key: "nbVoyages", label: "Nombre de voyages", type: "num", numeric: true }
  ],
  commerciaux: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "commercial", label: "Commercial" },
    { key: "commandes", label: "Nombre de commandes", type: "num", numeric: true },
    { key: "clients", label: "Clients distincts", type: "num", numeric: true }
  ],
  gestionnaires: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "gestionnaire", label: "Gestionnaire" },
    { key: "dossiers", label: "Nombre de dossiers gérés", type: "num", numeric: true }
  ],
  utilChauffeurs: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "chauffeur", label: "Chauffeur" },
    { key: "matricule", label: "Matricule", type: "mono" },
    { key: "voyages", label: "Nombre de voyages", type: "num", numeric: true },
    { key: "pct", label: "% d'utilisation", type: "num", numeric: true, format: (v) => formatPct(v, 1) }
  ],
  utilVehicules: [
    { key: "rang", label: "Rang", type: "num", numeric: true },
    { key: "vehicule", label: "Véhicule" },
    { key: "identifiant", label: "Identifiant", type: "mono" },
    { key: "immatriculation", label: "Immatriculation", type: "mono" },
    { key: "voyages", label: "Nombre de voyages", type: "num", numeric: true },
    { key: "pct", label: "% d'utilisation", type: "num", numeric: true, format: (v) => formatPct(v, 1) }
  ]
};

function statChartHeight(n, min = 220, perRow = 30, max = 620) {
  return Math.min(max, Math.max(min, n * perRow));
}

function renderRankingChart(canvasId, wrapId, rows, labelKey, valueKey, color, limit = 15, datasetLabel = "Voyages") {
  const wrap = document.getElementById(wrapId);
  const top = (rows || []).slice(0, limit);
  if (wrap) wrap.style.height = `${statChartHeight(top.length)}px`;
  createHorizontalBarChart(
    canvasId,
    top.map((r) => r[labelKey]),
    [barDataset(datasetLabel, top.map((r) => r[valueKey]), color)]
  );
}

function renderUtilisationSubListsIn(prefix, data, topId, bottomId, jamaisId) {
  const fmtItem = (r, labelKey, matKey) =>
    `<li class="stat-subblock__item"><span>${r[labelKey]}${matKey && r[matKey] && r[matKey] !== "—" ? ` (${r[matKey]})` : ""}</span><span class="stat-subblock__value">${formatNumber(r.voyages)} voy. · ${formatPct(r.pct, 1)}</span></li>`;
  const emptyHtml = `<li class="stat-subblock__empty">Aucune donnée disponible</li>`;

  const labelKey = prefix === "chauffeurs" ? "chauffeur" : "vehicule";
  const matKey = prefix === "chauffeurs" ? "matricule" : "immatriculation";

  const top10El = document.getElementById(topId);
  if (top10El) top10El.innerHTML = data.top10.length ? data.top10.map((r) => fmtItem(r, labelKey, matKey)).join("") : emptyHtml;

  const bottom10El = document.getElementById(bottomId);
  if (bottom10El) bottom10El.innerHTML = data.bottom10.length ? data.bottom10.map((r) => fmtItem(r, labelKey, matKey)).join("") : emptyHtml;

  const jamaisEl = document.getElementById(jamaisId);
  if (jamaisEl) {
    jamaisEl.innerHTML = data.jamaisUtilises.length
      ? data.jamaisUtilises.map((r) => `<li class="stat-subblock__item"><span>${r[labelKey]}${r[matKey] && r[matKey] !== "—" ? ` (${r[matKey]})` : ""}</span><span class="stat-subblock__value">0 voy.</span></li>`).join("")
      : `<li class="stat-subblock__empty">Aucun — tous ont réalisé au moins un voyage</li>`;
  }
}

function renderUtilisationSubLists(prefix, data) {
  renderUtilisationSubListsIn(
    prefix,
    data,
    `list-stat-${prefix}-top10`,
    `list-stat-${prefix}-bottom10`,
    `list-stat-${prefix}-jamais`
  );
}

function initStatsDirectionGenerale() {
  const r = {};

  r.logisticiens = initStatTable({
    tbodyId: "tbody-stat-logisticiens",
    theadId: "thead-stat-logisticiens",
    searchInputId: "search-stat-logisticiens",
    countId: "search-stat-logisticiens-count",
    paginationId: "pagination-stat-logisticiens",
    csvBtnId: "btn-csv-stat-logisticiens",
    pdfBtnId: "btn-pdf-stat-logisticiens",
    title: "Performance des logisticiens",
    defaultSortKey: "voyages",
    columns: STAT_COLUMNS.logisticiens,
    getRows: () => StatsDG.lastData.logisticiens || []
  });

  r.rentables = initStatTable({
    tbodyId: "tbody-stat-rentables",
    theadId: "thead-stat-rentables",
    searchInputId: "search-stat-rentables",
    countId: "search-stat-rentables-count",
    paginationId: "pagination-stat-rentables",
    csvBtnId: "btn-csv-stat-rentables",
    pdfBtnId: "btn-pdf-stat-rentables",
    title: "Top chauffeurs",
    defaultSortKey: "nbVoyages",
    columns: STAT_COLUMNS.rentables,
    getRows: () => StatsDG.lastData.rentables || []
  });

  r.commerciaux = initStatTable({
    tbodyId: "tbody-stat-commerciaux",
    theadId: "thead-stat-commerciaux",
    searchInputId: "search-stat-commerciaux",
    countId: "search-stat-commerciaux-count",
    paginationId: "pagination-stat-commerciaux",
    csvBtnId: "btn-csv-stat-commerciaux",
    pdfBtnId: "btn-pdf-stat-commerciaux",
    title: "Performance des commerciaux",
    defaultSortKey: "commandes",
    columns: STAT_COLUMNS.commerciaux,
    getRows: () => StatsDG.lastData.commerciaux || []
  });

  r.gestionnaires = initStatTable({
    tbodyId: "tbody-stat-gestionnaires",
    theadId: "thead-stat-gestionnaires",
    searchInputId: "search-stat-gestionnaires",
    countId: "search-stat-gestionnaires-count",
    paginationId: "pagination-stat-gestionnaires",
    csvBtnId: "btn-csv-stat-gestionnaires",
    pdfBtnId: "btn-pdf-stat-gestionnaires",
    title: "Performance des gestionnaires",
    defaultSortKey: "dossiers",
    columns: STAT_COLUMNS.gestionnaires,
    getRows: () => StatsDG.lastData.gestionnaires || []
  });

  r.utilChauffeurs = initStatTable({
    tbodyId: "tbody-stat-util-chauffeurs",
    theadId: "thead-stat-util-chauffeurs",
    searchInputId: "search-stat-util-chauffeurs",
    countId: "search-stat-util-chauffeurs-count",
    paginationId: "pagination-stat-util-chauffeurs",
    csvBtnId: "btn-csv-stat-util-chauffeurs",
    pdfBtnId: "btn-pdf-stat-util-chauffeurs",
    title: "Taux d'utilisation des chauffeurs",
    defaultSortKey: "voyages",
    columns: STAT_COLUMNS.utilChauffeurs,
    getRows: () => (StatsDG.lastData.utilChauffeurs || {}).rows || []
  });

  r.utilVehicules = initStatTable({
    tbodyId: "tbody-stat-util-vehicules",
    theadId: "thead-stat-util-vehicules",
    searchInputId: "search-stat-util-vehicules",
    countId: "search-stat-util-vehicules-count",
    paginationId: "pagination-stat-util-vehicules",
    csvBtnId: "btn-csv-stat-util-vehicules",
    pdfBtnId: "btn-pdf-stat-util-vehicules",
    title: "Taux d'utilisation des véhicules",
    defaultSortKey: "voyages",
    columns: STAT_COLUMNS.utilVehicules,
    getRows: () => (StatsDG.lastData.utilVehicules || {}).rows || []
  });

  return r;
}

function renderStatsDirectionGenerale() {
  if (!StatsDG.renderers) StatsDG.renderers = initStatsDirectionGenerale();
  const r = StatsDG.renderers;

  StatsDG.lastData.logisticiens = computeLogisticienPerformance();
  r.logisticiens();
  renderRankingChart("chart-stat-logisticiens", "chartwrap-stat-logisticiens", StatsDG.lastData.logisticiens, "logisticien", "voyages", CHART_COLORS.primary);

  StatsDG.lastData.rentables = computeChauffeursRentables();
  r.rentables();
  renderRankingChart("chart-stat-rentables", "chartwrap-stat-rentables", StatsDG.lastData.rentables, "chauffeur", "nbVoyages", CHART_COLORS.success, 15, "Voyages");

  StatsDG.lastData.commerciaux = computeCommerciauxPerformance();
  r.commerciaux();
  renderRankingChart("chart-stat-commerciaux", "chartwrap-stat-commerciaux", StatsDG.lastData.commerciaux, "commercial", "commandes", CHART_COLORS.purple, 15, "Commandes");

  StatsDG.lastData.gestionnaires = computeGestionnairesPerformance();
  r.gestionnaires();
  renderRankingChart("chart-stat-gestionnaires", "chartwrap-stat-gestionnaires", StatsDG.lastData.gestionnaires, "gestionnaire", "dossiers", CHART_COLORS.info, 15, "Dossiers");

  StatsDG.lastData.utilChauffeurs = computeChauffeursUtilisation();
  r.utilChauffeurs();
  renderRankingChart("chart-stat-util-chauffeurs", "chartwrap-stat-util-chauffeurs", StatsDG.lastData.utilChauffeurs.rows, "chauffeur", "voyages", CHART_COLORS.info);
  renderUtilisationSubLists("chauffeurs", StatsDG.lastData.utilChauffeurs);

  StatsDG.lastData.utilVehicules = computeVehiculesUtilisation();
  r.utilVehicules();
  renderRankingChart("chart-stat-util-vehicules", "chartwrap-stat-util-vehicules", StatsDG.lastData.utilVehicules.rows, "vehicule", "voyages", CHART_COLORS.warning);
  renderUtilisationSubLists("vehicules", StatsDG.lastData.utilVehicules);
}

/* ───────── Statistiques — modale d'agrandissement ───────── */

/**
 * Chaque bloc Statistiques est agrandissable : un clic sur le panneau (ou
 * son bouton "Agrandir") ouvre une modale qui réutilise EXACTEMENT les
 * mêmes données que le bloc (StatsDG.lastData, jamais recalculées) — même
 * tableau (recherche/tri/pagination/export CSV/PDF via initStatTable),
 * même graphique (mêmes couleurs/légende), même filtre de période. Un
 * bouton "Voir le détail" ouvre le module correspondant (switchTab) quand
 * il existe. Le corps de la modale est reconstruit à chaque ouverture avec
 * des identifiants suffixés par le bloc : aucune collision de ChartRegistry
 * ni de doublons de listeners (les anciens nœuds sont retirés du DOM).
 */
const StatDetail = { current: null, canvasId: null, table: null };

const STAT_DETAIL_BLOCKS = {
  top_clients: {
    title: "Top Clients",
    moduleTab: "commande",
    getRows: () => StatsDG.lastData.topClients || [],
    columns: STAT_COLUMNS.topClients,
    chart: { type: "top", valueLabel: "Montant", color: CHART_COLORS.primary }
  },
  top_chauffeurs: {
    title: "Top Chauffeurs",
    moduleTab: "voyage",
    getRows: () => StatsDG.lastData.topChauffeurs || [],
    columns: STAT_COLUMNS.topChauffeurs,
    chart: { type: "top", valueLabel: "Voyages", color: CHART_COLORS.info }
  },
  top_vehicules: {
    title: "Top Véhicules",
    moduleTab: "voyage",
    getRows: () => StatsDG.lastData.topVehicules || [],
    columns: STAT_COLUMNS.topVehicules,
    chart: { type: "top", valueLabel: "Voyages", color: CHART_COLORS.warning }
  },
  logisticiens: {
    title: "Performance des logisticiens",
    moduleTab: "voyage",
    getRows: () => StatsDG.lastData.logisticiens || [],
    columns: STAT_COLUMNS.logisticiens,
    defaultSortKey: "voyages",
    chart: { type: "ranking", labelKey: "logisticien", valueKey: "voyages", color: CHART_COLORS.primary }
  },
  rentables: {
    title: "Top chauffeurs",
    moduleTab: "voyage",
    getRows: () => StatsDG.lastData.rentables || [],
    columns: STAT_COLUMNS.rentables,
    defaultSortKey: "nbVoyages",
    chart: { type: "ranking", labelKey: "chauffeur", valueKey: "nbVoyages", color: CHART_COLORS.success, limit: 15, datasetLabel: "Voyages" }
  },
  commerciaux: {
    title: "Performance des commerciaux",
    moduleTab: "commande",
    getRows: () => StatsDG.lastData.commerciaux || [],
    columns: STAT_COLUMNS.commerciaux,
    defaultSortKey: "commandes",
    chart: { type: "ranking", labelKey: "commercial", valueKey: "commandes", color: CHART_COLORS.purple, limit: 15, datasetLabel: "Commandes" }
  },
  gestionnaires: {
    title: "Performance des gestionnaires",
    moduleTab: "commande",
    getRows: () => StatsDG.lastData.gestionnaires || [],
    columns: STAT_COLUMNS.gestionnaires,
    defaultSortKey: "dossiers",
    chart: { type: "ranking", labelKey: "gestionnaire", valueKey: "dossiers", color: CHART_COLORS.info, limit: 15, datasetLabel: "Dossiers" }
  },
  util_chauffeurs: {
    title: "Taux d'utilisation et rotation des chauffeurs",
    moduleTab: "voyage",
    getRows: () => (StatsDG.lastData.utilChauffeurs || {}).rows || [],
    columns: STAT_COLUMNS.utilChauffeurs,
    defaultSortKey: "voyages",
    sublists: { prefix: "chauffeurs", getData: () => StatsDG.lastData.utilChauffeurs },
    chart: { type: "ranking", labelKey: "chauffeur", valueKey: "voyages", color: CHART_COLORS.info }
  },
  util_vehicules: {
    title: "Taux d'utilisation et rotation des véhicules",
    moduleTab: "voyage",
    getRows: () => (StatsDG.lastData.utilVehicules || {}).rows || [],
    columns: STAT_COLUMNS.utilVehicules,
    defaultSortKey: "voyages",
    sublists: { prefix: "vehicules", getData: () => StatsDG.lastData.utilVehicules },
    chart: { type: "ranking", labelKey: "vehicule", valueKey: "voyages", color: CHART_COLORS.warning }
  }
};

function statDetailTheadHtml(columns) {
  return `<tr>${columns
    .map(
      (c) =>
        `<th data-sort-key="${c.key}" class="${c.numeric ? "cell-num" : ""}">${c.label} <i class="bi stat-th-icon bi-arrow-down-up"></i></th>`
    )
    .join("")}</tr>`;
}

function statDetailSubgridHtml(prefix) {
  const labels =
    prefix === "chauffeurs"
      ? ["Chauffeurs les plus utilisés", "Chauffeurs les moins utilisés", "Chauffeurs sans voyage sur la période"]
      : ["Véhicules les plus utilisés", "Véhicules les moins utilisés", "Véhicules sans voyage sur la période"];
  return `<div class="stat-subblock"><div class="stat-subblock__title">${labels[0]}</div><ul class="stat-subblock__list" id="detail-list-stat-${prefix}-top10"></ul></div>
  <div class="stat-subblock"><div class="stat-subblock__title">${labels[1]}</div><ul class="stat-subblock__list" id="detail-list-stat-${prefix}-bottom10"></ul></div>
  <div class="stat-subblock"><div class="stat-subblock__title">${labels[2]}</div><ul class="stat-subblock__list" id="detail-list-stat-${prefix}-jamais"></ul></div>`;
}

function renderStatDetailChart(blockKey) {
  const cfg = STAT_DETAIL_BLOCKS[blockKey];
  const chart = cfg.chart;
  if (!chart) return;
  const wrap = document.getElementById(`chartwrap-stat-detail-${blockKey}`);
  if (wrap) wrap.style.height = "";

  if (chart.type === "top") {
    const items = cfg.getRows() || [];
    createBarChart(
      `chart-stat-detail-${blockKey}`,
      items.length ? items.map((x) => x.name) : ["—"],
      [barDataset(chart.valueLabel, items.length ? items.map((x) => x.raw ?? 0) : [0], chart.color)],
      { plugins: { legend: { display: false } } }
    );
  } else {
    renderRankingChart(
      `chart-stat-detail-${blockKey}`,
      `chartwrap-stat-detail-${blockKey}`,
      cfg.getRows() || [],
      chart.labelKey,
      chart.valueKey,
      chart.color,
      chart.limit,
      chart.datasetLabel
    );
  }
}

function openStatDetail(blockKey) {
  const cfg = STAT_DETAIL_BLOCKS[blockKey];
  const modal = document.getElementById("modal-stat-detail");
  if (!cfg || !modal) return;

  StatDetail.current = blockKey;
  StatDetail.canvasId = `chart-stat-detail-${blockKey}`;

  const titleEl = document.getElementById("stat-detail-title");
  if (titleEl) titleEl.textContent = cfg.title;
  const subEl = document.getElementById("stat-detail-subtitle");
  if (subEl) {
    const label = typeof getPeriodLabel === "function" ? getPeriodLabel() : "";
    subEl.textContent = label ? `Période : ${label}` : "";
    subEl.hidden = !label;
  }

  const modBtn = document.getElementById("btn-stat-detail-module");
  const modLabel = document.getElementById("btn-stat-detail-module-label");
  if (modBtn && modLabel) {
    modBtn.hidden = !cfg.moduleTab;
    modLabel.textContent = cfg.moduleTab ? `Voir le détail — ${TAB_LABELS[cfg.moduleTab] || cfg.moduleTab}` : "";
  }

  const body = document.getElementById("stat-detail-body");
  if (body) {
    body.innerHTML = `
      <div class="chart-box chart-box--sm mb-3" id="chartwrap-stat-detail-${blockKey}"><canvas id="chart-stat-detail-${blockKey}"></canvas></div>
      <div id="stat-detail-subgrid-${blockKey}" class="stat-subgrid" hidden></div>
      <div class="table-toolbar mb-3">
        <div class="list-search"><i class="bi bi-search"></i><input type="search" id="search-stat-detail-${blockKey}" placeholder="Rechercher…" /></div>
        <span class="search-result-count" id="search-stat-detail-${blockKey}-count"></span>
        <button type="button" class="btn btn-outline-secondary" id="btn-stat-detail-${blockKey}-csv"><i class="bi bi-filetype-csv"></i> Exporter en CSV</button>
        <button type="button" class="btn btn-primary" id="btn-stat-detail-${blockKey}-pdf"><i class="bi bi-file-earmark-pdf"></i> Exporter en PDF</button>
      </div>
      <div class="data-table-wrap data-table-wrap--scroll"><table class="data-table"><thead id="thead-stat-detail-${blockKey}"></thead><tbody id="tbody-stat-detail-${blockKey}"></tbody></table></div>
      <div class="stat-pagination" id="pagination-stat-detail-${blockKey}"></div>`;
    ExportMenu.enhance(body); // CSV + PDF -> menu « Exporter » (CSV, Excel, PDF, Word)

    const thead = document.getElementById(`thead-stat-detail-${blockKey}`);
    if (thead) thead.innerHTML = statDetailTheadHtml(cfg.columns);

    const subgrid = document.getElementById(`stat-detail-subgrid-${blockKey}`);
    if (subgrid) {
      subgrid.hidden = !cfg.sublists;
      if (cfg.sublists) subgrid.innerHTML = statDetailSubgridHtml(cfg.sublists.prefix);
    }

    StatDetail.table = initStatTable({
      tbodyId: `tbody-stat-detail-${blockKey}`,
      theadId: `thead-stat-detail-${blockKey}`,
      searchInputId: `search-stat-detail-${blockKey}`,
      countId: `search-stat-detail-${blockKey}-count`,
      paginationId: `pagination-stat-detail-${blockKey}`,
      csvBtnId: `btn-stat-detail-${blockKey}-csv`,
      pdfBtnId: `btn-stat-detail-${blockKey}-pdf`,
      title: cfg.title,
      defaultSortKey: cfg.defaultSortKey || null,
      columns: cfg.columns,
      getRows: cfg.getRows
    });
    StatDetail.table();

    renderStatDetailChart(blockKey);

    if (cfg.sublists) {
      renderUtilisationSubListsIn(
        cfg.sublists.prefix,
        cfg.sublists.getData(),
        `detail-list-stat-${cfg.sublists.prefix}-top10`,
        `detail-list-stat-${cfg.sublists.prefix}-bottom10`,
        `detail-list-stat-${cfg.sublists.prefix}-jamais`
      );
    }
  }

  if (window.bootstrap) window.bootstrap.Modal.getOrCreateInstance(modal).show();
}

function initStatDetailModal() {
  const tab = document.getElementById("tab-statistiques");
  if (tab) {
    tab.addEventListener("click", (e) => {
      const enlarge = e.target.closest(".btn-stat-enlarge");
      if (enlarge) {
        openStatDetail(enlarge.dataset.statBlock);
        return;
      }
      const panel = e.target.closest(".panel--clickable[data-stat-block]");
      if (!panel) return;
      if (e.target.closest("input, select, textarea, button, a, th, .stat-pagination")) return;
      openStatDetail(panel.dataset.statBlock);
    });
  }

  document.getElementById("btn-stat-detail-module")?.addEventListener("click", () => {
    const cfg = STAT_DETAIL_BLOCKS[StatDetail.current];
    const modal = document.getElementById("modal-stat-detail");
    if (modal && window.bootstrap) window.bootstrap.Modal.getOrCreateInstance(modal).hide();
    if (cfg && cfg.moduleTab && typeof switchTab === "function") switchTab(cfg.moduleTab);
  });

  document.getElementById("modal-stat-detail")?.addEventListener("hidden.bs.modal", () => {
    if (StatDetail.canvasId && typeof destroyChart === "function") destroyChart(StatDetail.canvasId);
    StatDetail.current = null;
    StatDetail.canvasId = null;
    StatDetail.table = null;
  });
}

/* ───────── Rapports ───────── */

function renderReportsFromStore() {
  // Point 8 — Tous les KPI de la section Rapports sont supprimés : seul
  // l'Explorateur de données est conservé.
  renderExplorer();
  renderReportBuilder();
}

function buildExplorerRows() {
  const rows = [];
  const push = (app, ref, montant, statut, date, termine) => {
    rows.push({ app, ref, montant, statut, date, termine });
  };

  (Store.data.commandes || []).forEach((r) =>
    push(
      "Commande",
      r.reference || r.numero_commande || "—",
      formatMoney(parseAmount(r.montant), false) || "—",
      r.statut || "—",
      formatDate(r.lastUpdate || r.date_commande) || "—",
      false
    )
  );
  (Store.data.factures || []).forEach((r) => {
    const s = (r.statut || "").toLowerCase();
    push(
      "Facturation",
      r.reference || r.numero_facture || "—",
      formatMoney(parseAmount(r.montant_ttc), false) || "—",
      r.statut || "—",
      formatDate(r.lastUpdate) || "—",
      s.includes("pay") || s.includes("termin") || s.includes("done")
    );
  });
  (Store.data.caisse || []).forEach((r) =>
    push(
      "Caisse",
      r.reference || "—",
      formatMoney(parseAmount(r.montant), false) || "—",
      r.type || r.statut || "—",
      formatDate(r.lastUpdate || r.dateOperation) || "—",
      true
    )
  );
  getAllVoyages().forEach((r) => {
    const s = (r.statut || "").toLowerCase();
    push(
      "Voyage",
      r.reference || r.numero_voyage || "—",
      formatMoney(parseAmount(r.montant_voyage), false) || "—",
      r.statut || "—",
      formatDate(r.lastUpdate || r.date_depart_effectif) || "—",
      s.includes("termin") || s.includes("done") || !!r.date_retour_effectif
    );
  });
  (Store.data.guerite || []).forEach((r) =>
    push(
      "Guérite",
      r.reference || r.vehicule_immatriculation || "—",
      "—",
      r.statut || r.decision_sortie || "—",
      formatDate(r.lastUpdate || r.date_sortie) || "—",
      true
    )
  );
  getAllVoyages()
    .filter((r) => parseAmount(r.carburant) > 0)
    .forEach((r) =>
      push(
        "Carburation",
        r.vehicule_immatriculation || r.reference || "—",
        formatLitres(parseAmount(r.carburant)) || "—",
        "—",
        formatDate(r.lastUpdate) || "—",
        true
      )
    );

  return rows;
}

function renderExplorer() {
  const appFilter = document.getElementById("explorer-app")?.value || "toutes";
  const hideDone = document.getElementById("explorer-hide-done")?.checked;
  const q = (document.getElementById("search-explorer")?.value || "").trim().toLowerCase();

  const appKey = (name) =>
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  const sourceByApp = {
    commande: [Store.data.commandes || [], "commande"],
    voyage: [getAllVoyages(), "voyage"],
    caisse: [Store.data.caisse || [], "caisse"],
    facturation: [Store.data.factures || [], "facturation"],
    carburation: [Store.data.carburation || [], "carburation"],
    guerite: [Store.data.guerite || [], "guerite"],
    exploitation: [getVoyagesExploitationEnMission(), "voyage"]
  };
  if (sourceByApp[appFilter]) {
    let [sourceRows, moduleKey] = sourceByApp[appFilter];
    if (q) sourceRows = sourceRows.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
    initPaginatedDynamicTable({
      theadId: "thead-explorer",
      tbodyId: "tbody-explorer",
      countId: "search-explorer-count",
      paginationId: "pagination-explorer",
      rows: sortDossiersRecents(sourceRows, moduleKey),
      moduleKey,
      pageSize: 100,
      csvBtnId: "btn-explorer-csv",
      pdfBtnId: "btn-explorer-pdf",
      title: "Rapport"
    });
    return;
  }

  let rows = buildExplorerRows();
  if (appFilter !== "toutes") {
    rows = rows.filter((r) => appKey(r.app) === appKey(appFilter));
  }
  if (hideDone) rows = rows.filter((r) => !r.termine);
  if (q) {
    rows = rows.filter((r) => Object.values(r).join(" ").toLowerCase().includes(q));
  }

  // Tri récent → ancien sur la colonne date de l'Explorateur (DD/MM/AAAA).
  rows = rows.slice().sort((a, b) => {
    const ta = explorerDateTs(a.date);
    const tb = explorerDateTs(b.date);
    if (ta === tb) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return tb - ta;
  });

  initPaginatedDynamicTable({
    tbodyId: "tbody-explorer",
    countId: "search-explorer-count",
    paginationId: "pagination-explorer",
    rows,
    columns: [
      { key: "app", label: "Application" },
      { key: "ref", label: "Référence", type: "ref" },
      { key: "montant", label: "Montant", type: "mono" },
      { key: "statut", label: "Statut", type: "badge" },
      { key: "date", label: "Date", type: "mono" }
    ],
    pageSize: 100,
    csvBtnId: "btn-explorer-csv",
    pdfBtnId: "btn-explorer-pdf",
    title: "Rapport"
  });
}

/** Timestamp d'une date affichée "JJ/MM/AAAA" (Explorateur) ; null si invalide. */
function explorerDateTs(dstr) {
  const m = String(dstr || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const t = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
  return Number.isFinite(t) ? t : null;
}

function bindExplorerFilters() {
  ["search-explorer", "explorer-app", "explorer-hide-done"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener(id === "search-explorer" ? "input" : "change", renderExplorer);
  });
}

/* ───────── KPI helper commun apps ───────── */

function fillKpiGrid(containerId, items) {
  const el = document.getElementById(containerId);
  if (!el) return;
  // Task 1 (responsive KPI) : quand la section ne compte que 3 KPI, on
  // applique la grille 33 % / 33 % / 33 % (kpi-grid--3) au lieu de la
  // grille par défaut à 4 colonnes, qui laisserait un espace vide à droite.
  el.classList.toggle("kpi-grid--3", items.length === 3);
  el.innerHTML = items
    .map(
      (k) => `
    <div class="kpi-card fade-in-up ${k.missing ? "is-na" : ""} ${k.drilldown ? "kpi-card--clickable" : ""} ${k.detail ? "kpi-card--facturation" : ""}" ${k.drilldown ? `data-kpi-drilldown="${k.drilldown}" role="button" tabindex="0"` : ""}>
      <div class="kpi-card__icon ${k.variant}"><i class="bi ${k.icon}"></i></div>
      <div class="kpi-card__body">
        <div class="kpi-card__value ${k.missing ? "kpi-na" : ""}">${k.value ?? "—"}</div>
        ${k.detail ? `<div class="kpi-card__detail">${k.detail}</div><div class="kpi-card__separator"></div>` : ""}
        <div class="kpi-card__label">${k.label}</div>
        ${k.hint ? `<div class="kpi-card__hint">${k.hint}</div>` : ""}
      </div>
    </div>`
    )
    .join("");
}

const KpiDrilldowns = {};
function registerKpiDrilldown(id, title, rows, moduleKey, columns, dynamicColumns, statTable) {
  KpiDrilldowns[id] = { title, rows, moduleKey, columns, dynamicColumns, statTable };
  return id;
}

function initKpiDrilldown() {
  document.addEventListener("click", (e) => {
    const card = e.target.closest("[data-kpi-drilldown]");
    if (card) openKpiDrilldown(card.dataset.kpiDrilldown);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest("[data-kpi-drilldown]");
    if (card) { e.preventDefault(); openKpiDrilldown(card.dataset.kpiDrilldown); }
  });
}

// Le corps de la modale KPI est reconstruit à chaque ouverture : les
// éléments (recherche, compteur, en-tête, tableau, pagination, exports)
// sont frais à chaque fois, donc aucune fuite de listeners ni conflit
// d'état entre deux ouvertures consécutives.
function openKpiDrilldown(id) {
  const detail = KpiDrilldowns[id];
  if (!detail) return;
  const rows = sortDossiersRecents(detail.rows || [], detail.moduleKey);

  document.getElementById("modal-kpi-drilldown-title").textContent = detail.title;
  const body = document.getElementById("modal-kpi-drilldown-body");
  if (body) {
    body.innerHTML = `
      <div class="table-toolbar mb-3"><div class="list-search"><i class="bi bi-search"></i><input type="search" id="search-kpi-drilldown" placeholder="Rechercher…" /></div><button type="button" class="btn btn-outline-secondary" id="btn-kpi-drilldown-csv"><i class="bi bi-filetype-csv"></i> Exporter en CSV</button><button type="button" class="btn btn-primary" id="btn-kpi-drilldown-pdf"><i class="bi bi-file-earmark-pdf"></i> Exporter en PDF</button></div>
      <div class="search-result-count" id="search-kpi-drilldown-count"></div>
      <div class="data-table-wrap data-table-wrap--scroll"><table class="data-table"><thead id="thead-kpi-drilldown"></thead><tbody id="tbody-kpi-drilldown"></tbody></table></div>
      <div class="stat-pagination" id="pagination-kpi-drilldown"></div>`;
    ExportMenu.enhance(body); // CSV + PDF -> menu « Exporter » (CSV, Excel, PDF, Word)
  }

  if (detail.statTable && detail.columns) {
    // Vues dédiées à colonnes fixes (Chauffeurs mobilisés, Véhicules
    // mobilisés) : recherche, tri, pagination, export CSV/PDF sur le jeu
    // complet — jamais la page courante.
    const thead = document.getElementById("thead-kpi-drilldown");
    if (thead) thead.innerHTML = statDetailTheadHtml(detail.columns);
    initStatTable({
      tbodyId: "tbody-kpi-drilldown",
      theadId: "thead-kpi-drilldown",
      searchInputId: "search-kpi-drilldown",
      countId: "search-kpi-drilldown-count",
      paginationId: "pagination-kpi-drilldown",
      csvBtnId: "btn-kpi-drilldown-csv",
      pdfBtnId: "btn-kpi-drilldown-pdf",
      title: detail.title,
      defaultSortKey: "voyages",
      defaultSortDir: "desc",
      columns: detail.columns,
      getRows: () => detail.rows
    })();
  } else if (detail.columns) {
    const thead = document.getElementById("thead-kpi-drilldown");
    if (thead) {
      thead.innerHTML = `<tr>${detail.columns
        .map((c) => `<th>${c.label || FIELD_LABELS[c.key] || humanizeFieldKey(c.key)}</th>`)
        .join("")}</tr>`;
    }
    initPaginatedDynamicTable({
      tbodyId: "tbody-kpi-drilldown",
      searchInputId: "search-kpi-drilldown",
      countId: "search-kpi-drilldown-count",
      paginationId: "pagination-kpi-drilldown",
      rows,
      columns: detail.columns,
      pageSize: 100,
      csvBtnId: "btn-kpi-drilldown-csv",
      pdfBtnId: "btn-kpi-drilldown-pdf",
      title: detail.title
    });
  } else {
    initPaginatedDynamicTable({
      theadId: "thead-kpi-drilldown",
      tbodyId: "tbody-kpi-drilldown",
      searchInputId: "search-kpi-drilldown",
      countId: "search-kpi-drilldown-count",
      paginationId: "pagination-kpi-drilldown",
      rows,
      moduleKey: detail.moduleKey,
      forcedColumns: detail.dynamicColumns,
      pageSize: 100,
      csvBtnId: "btn-kpi-drilldown-csv",
      pdfBtnId: "btn-kpi-drilldown-pdf",
      title: detail.title
    });
  }

  window.bootstrap?.Modal.getOrCreateInstance(document.getElementById("modal-kpi-drilldown")).show();
}

/* ───────── Facturation ───────── */

/**
 * Recherche une immatriculation directement portée par la facture elle-même
 * (avant de se rabattre sur facturelignes) — n'importe lequel des noms de
 * champ déjà utilisés ailleurs dans le projet pour un véhicule.
 */
const FACTURE_PLATE_FIELDS = ["immatriculation", "immatriculation_vehicule", "vehicule_immatriculation", "immatriculation_tracteur", "vehicule"];

function getDirectFacturePlate(facture) {
  for (const field of FACTURE_PLATE_FIELDS) {
    const v = facture?.[field];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

/**
 * "Immatriculation Véhicule" — demande "Réorganisation des colonnes" :
 * si l'information n'est pas directement sur la facture, elle est
 * récupérée depuis facturelignes ; plusieurs véhicules distincts sont
 * affichés comme "PLAQUE (+n)" (premier véhicule + nombre d'autres).
 */
function computeFactureImmatriculationVehicule(facture) {
  const lignes = Array.isArray(facture?.facturelignes) ? facture.facturelignes : [];
  const seen = new Set();
  const plates = [];
  lignes.forEach((ligne) => {
    for (const field of FACTURE_PLATE_FIELDS) {
      const v = ligne?.[field];
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        const plate = String(v).trim();
        if (!seen.has(plate.toLowerCase())) {
          seen.add(plate.toLowerCase());
          plates.push(plate);
        }
        break;
      }
    }
  });
  if (!plates.length) return null;
  return plates.length === 1 ? plates[0] : `${plates[0]} (+${plates.length - 1})`;
}

/**
 * Copies d'affichage des factures pour le tableau PRINCIPAL uniquement :
 * ajoute la colonne "Immatriculation Véhicule" calculée depuis
 * facturelignes UNIQUEMENT si la facture n'a déjà aucun champ plaque
 * direct. Ne modifie jamais Store.data.factures (copie superficielle),
 * conformément à "ne pas modifier les données provenant de FormSolution".
 */
function buildFacturationDisplayRows(rows) {
  return (rows || []).map((r) => {
    if (getDirectFacturePlate(r)) return r;
    const computed = computeFactureImmatriculationVehicule(r);
    if (!computed) return r;
    return { ...r, immatriculation_vehicule: computed };
  });
}

/**
 * Lignes réellement affichées dans le tableau PRINCIPAL des factures
 * (mêmes règles que renderFacturation() ci-dessous : dossiers valides
 * uniquement, 100 premiers, colonne Immatriculation Véhicule calculée).
 * Réutilisée telle quelle par l'export PDF Facturation (export-pdf-facturation.js)
 * afin que le PDF reconstruit à partir des données JavaScript porte
 * exactement sur le même jeu de factures que celui affiché à l'écran.
 */
function getFacturationExportRows() {
  const fact = Store.data.factures || [];
  return buildFacturationDisplayRows(
    sortDossiersRecents(filterValidRows(fact, "factures"), "factures")
  );
}

/**
 * ─────────────────────────────────────────────────────────────────────
 * "Voyages à facturer" — Master/Detail à DEUX niveaux supplémentaires
 * (Actions DECARG puis Motifs facturables), demandé pour se rapprocher
 * du fonctionnement Master/Detail des grands ERP (SAP, Dynamics, Oracle
 * Fusion, Odoo…). Réutilise exactement les composants existants : classes
 * CSS .row-clickable/.row-detail/.detail-table-wrap/.data-table déjà
 * utilisées par le Master/Detail des lignes de facture, badgeHtml(),
 * formatMoney()/formatNumber(), et bindMasterDetailToggle() (voir
 * tables.js). Ne modifie jamais les données FormSolution : uniquement
 * de la lecture (getNestedArrayCI/getNestedObjectCI ci-dessous), aucune
 * écriture sur voyage/action/motif.
 * ─────────────────────────────────────────────────────────────────────
 */

/** Lecture d'un tableau imbriqué, insensible à la casse de la clé (les
 * dossiers FormSolution mélangent parfois casse capitalisée — ex.
 * "Actions", "Motifs", "Beneficiaire" — et minuscule). Si la valeur
 * trouvée est un objet (et non un tableau), ses valeurs sont utilisées
 * (cas d'un objet-index côté FormSolution). */
function getNestedArrayCI(obj, key) {
  if (!obj || typeof obj !== "object") return [];
  const foundKey = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  const val = foundKey ? obj[foundKey] : undefined;
  if (Array.isArray(val)) return val;
  if (val && typeof val === "object") return Object.values(val);
  return [];
}

/** Lecture d'un objet imbriqué, insensible à la casse de la clé (ex. "Beneficiaire"). */
function getNestedObjectCI(obj, key) {
  if (!obj || typeof obj !== "object") return {};
  const foundKey = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  const val = foundKey ? obj[foundKey] : undefined;
  return val && typeof val === "object" && !Array.isArray(val) ? val : {};
}

/** facturer_client = Oui, tolérant booléen `true` ou chaîne "Oui" (casse/accents). */
function isFacturerClientOui(value) {
  if (value === true) return true;
  if (typeof value === "string") return stripAccents(value).trim().toLowerCase() === "oui";
  return false;
}

/** Motifs FACTURABLES (facturer_client = Oui uniquement) d'une action. */
function getMotifsFacturables(action) {
  return getNestedArrayCI(action, "Motifs").filter((m) => isFacturerClientOui(m?.facturer_client));
}

/**
 * Actions DECARG facturables d'un voyage — les DEUX conditions ci-dessous
 * doivent être respectées SIMULTANÉMENT :
 *   1) code = DECARG (toute autre action, ex. CARBVEH/SORTPARC/CONFDEP…, ignorée)
 *   2) au moins un Motif avec facturer_client = Oui (sinon l'action DECARG
 *      elle-même n'est pas affichée).
 * Source : voyage.evenements_preparation[].Actions[].
 */
function getActionsDecargFacturables(voyage) {
  const evenements = getNestedArrayCI(voyage, "evenements_preparation");
  const actions = evenements.flatMap((ev) => getNestedArrayCI(ev, "Actions"));
  return actions.filter(
    (a) => a && String(a.code || "").trim().toUpperCase() === "DECARG" && getMotifsFacturables(a).length > 0
  );
}

/** Colonnes du tableau des Actions DECARG (niveau 2), dans l'ordre demandé. */
const ACTION_DECARG_COLUMNS = [
  { key: "code", label: "Code", cls: "ref" },
  { key: "nom", label: "Nom" },
  { key: "type", label: "Type" },
  { key: "validation_requise", label: "Validation requise" },
  { key: "choix_beneficiaire", label: "Choix bénéficiaire" },
  { key: "beneficiaire_nature", label: "Nature du bénéficiaire" },
  { key: "beneficiaire_matricule", label: "Matricule bénéficiaire", cls: "ref" },
  { key: "beneficiaire_nom", label: "Nom bénéficiaire" },
  { key: "beneficiaire_fonction", label: "Fonction bénéficiaire" },
  { key: "description", label: "Description" }
];

/** Colonnes du tableau des Motifs facturables (niveau 3), dans l'ordre demandé.
 * Montants/quantités formatés comme partout ailleurs dans le dashboard
 * (formatMoney/formatNumber : séparateur de milliers "fr-FR").
 * Convention numérique globale : cls "cell-num" → alignement automatique
 * à droite des colonnes numériques, y compris dans les tableaux imbriqués. */
const MOTIF_COLUMNS = [
  { key: "designation", label: "Désignation" },
  { key: "code", label: "Code", cls: "ref" },
  { key: "groupe", label: "Groupe" },
  { key: "reference", label: "Référence", cls: "ref" },
  { key: "quantite", label: "Quantité", type: "number", cls: "mono cell-num" },
  { key: "unite", label: "Unité" },
  { key: "prix_unitaire", label: "Prix unitaire", type: "money", cls: "mono cell-num" },
  { key: "montant", label: "Montant", type: "money", cls: "mono cell-num" },
  { key: "facturer_client", label: "Facturer client", type: "badge" }
];

function buildActionDecargDisplayRow(action) {
  const b = getNestedObjectCI(action, "Beneficiaire");
  return {
    code: action.code,
    nom: action.nom,
    type: action.type,
    validation_requise: action.validation_requise,
    choix_beneficiaire: action.choix_beneficiaire,
    beneficiaire_nature: b.nature,
    beneficiaire_matricule: b.matricule,
    beneficiaire_nom: b.nom,
    beneficiaire_fonction: b.fonction,
    description: action.description
  };
}

function formatActionDecargCellValue(value) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  return String(value);
}

function formatMotifCellValue(col, value) {
  if (col.type === "money") {
    if (value === undefined || value === null || value === "") return "—";
    return formatMoney(parseAmount(value)) || String(value);
  }
  if (col.type === "number") {
    if (value === undefined || value === null || value === "") return "—";
    const hasDecimal = String(value).replace(",", ".").includes(".");
    return formatNumber(parseAmount(value), hasDecimal ? 2 : 0) ?? String(value);
  }
  if (col.type === "badge") return badgeHtml(isFacturerClientOui(value) ? "Oui" : String(value ?? "—"));
  return formatActionDecargCellValue(value);
}

/** Tableau niveau 3 (Motifs facturables d'une action DECARG) — lecture seule,
 * jamais cliquable (dernier niveau de la hiérarchie). */
function buildMotifsTableHtml(motifs) {
  if (!motifs.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucun motif facturable</p></div>`;
  }
  const theadHtml = `<tr>${MOTIF_COLUMNS.map((c) => `<th>${c.label}</th>`).join("")}</tr>`;
  const tbodyHtml = motifs
    .map((m) => {
      const cells = MOTIF_COLUMNS.map((c) => {
        const cls = c.cls ? ` class="${c.cls}"` : "";
        return `<td${cls}>${formatMotifCellValue(c, m?.[c.key])}</td>`;
      }).join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody>${tbodyHtml}</tbody></table></div>`;
}

/** Compteur servant uniquement à donner un id de tbody unique par action
 * développable au sein d'un même rendu (aucune signification métier). */
let actionsDecargRenderSeq = 0;

/**
 * Tableau niveau 2 (Actions DECARG facturables d'un voyage) — chaque ligne
 * est intégralement cliquable (aucun bouton/flèche) et développe son
 * tableau de Motifs (niveau 3) juste en dessous, une seule action ouverte
 * à la fois. Appelé par renderDynamicTable() via detailOptions.buildDetailHtml
 * (voir tables.js) pour le tableau "Voyages à facturer".
 */
function buildActionsDecargTableHtml(voyage) {
  const actions = getActionsDecargFacturables(voyage);
  if (!actions.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucune action de décaissement facturable</p></div>`;
  }
  const theadHtml = `<tr>${ACTION_DECARG_COLUMNS.map((c) => `<th>${c.label}</th>`).join("")}</tr>`;
  const tbodyId = `tbody-actions-decarg-${++actionsDecargRenderSeq}`;
  const rowsHtml = actions
    .map((action) => {
      const display = buildActionDecargDisplayRow(action);
      const cells = ACTION_DECARG_COLUMNS.map((c) => {
        const cls = c.cls ? ` class="${c.cls}"` : "";
        return `<td${cls}>${formatActionDecargCellValue(display[c.key])}</td>`;
      }).join("");
      const motifsHtml = buildMotifsTableHtml(getMotifsFacturables(action));
      return (
        `<tr class="row-clickable">${cells}</tr>` +
        `<tr class="row-detail"><td colspan="${ACTION_DECARG_COLUMNS.length}">${motifsHtml}</td></tr>`
      );
    })
    .join("");
  return `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody id="${tbodyId}">${rowsHtml}</tbody></table></div>`;
}

function renderFacturation() {
  const fact = Store.data.factures || [];
  // Bloc 2/4 — KPI calculés à partir du véritable statut FormSolution
  // (champ `statutFacture`), aucune heuristique de mots-clés.
  const emises = fact.length;
  const payees = countFacturesPayeesReel(fact);
  const ttc = sumMontantTtc(fact);
  const facturesValidees = getFacturesValidees(fact);
  const montantValidees = sumMontantTtc(facturesValidees);
  const facturesPayeesRows = getFacturesPayees(fact);
  // KPI — Montant des factures payées (statutFacture = PAYÉ, exclusivement).
  const montantPayees = computeMontantFacturesPayees(fact);
  // KPI "Factures en attente de paiement" (statutFacture = ACCEPTÉ/ACCEPTE,
  // exclusivement) : même ensemble de factures pour le nombre et le montant.
  const facturesEnAttentePaiement = getFacturesEnAttentePaiement(fact);
  const montantAttentePaiement = computeMontantFacturesEnAttentePaiement(fact);

  // Page complète Facturation : les 5 KPI sont toujours présents.
  fillKpiGrid("kpi-facturation", [
    { label: "Factures établies", value: formatMoney(ttc), detail: `${formatNumber(emises)} facture${emises > 1 ? "s" : ""}`, icon: "bi-cash", variant: "info", drilldown: registerKpiDrilldown("fact-toutes", "Toutes les factures", fact, "facturation") },
    { label: "Factures validées", value: formatMoney(montantValidees), detail: `${formatNumber(facturesValidees.length)} facture${facturesValidees.length > 1 ? "s" : ""}`, icon: "bi-receipt", variant: "primary", drilldown: registerKpiDrilldown("fact-validees", "Factures validées", facturesValidees, "facturation") },
    { label: "Factures payées", value: formatMoney(montantPayees), detail: `${formatNumber(payees)} facture${payees > 1 ? "s" : ""}`, icon: "bi-check2-circle", variant: "success", drilldown: registerKpiDrilldown("fact-payees", "Factures payées", facturesPayeesRows, "facturation") },
    { label: "Factures en attente de paiement", value: formatMoney(montantAttentePaiement), detail: `${formatNumber(facturesEnAttentePaiement.length)} facture${facturesEnAttentePaiement.length > 1 ? "s" : ""}`, icon: "bi-hourglass-split", variant: "warning", drilldown: registerKpiDrilldown("fact-attente-paiement", "Factures en attente de paiement", facturesEnAttentePaiement, "facturation") }

  ]);

  // Histogramme "Montant facturé - Évolution" — une barre par jour de la
  // période sélectionnée (filtre 7/14/30 jours ou personnalisé), calculé
  // sur les factures ÉTABLIES (toutes, mêmes données que le KPI "Factures
  // établies" ci-dessus) : la somme des barres doit toujours être
  // strictement égale au montant de ce KPI.
  const hist = seriesFacturationHistogram(fact);
  createBarChart(
    "chart-facturation",
    hist.labels.length ? hist.labels : ["—"],
    [barDataset("Montant facturé (FCFA)", hist.values.length ? hist.values : [0], CHART_COLORS.primary)],
    { plugins: { legend: { display: false } } }
  );

  // Bloc 5 — Liste des factures : mêmes règles d'exclusion des dossiers
  // vides/incomplets que dashboardv22.html (référence nulle, montant_ttc
  // nul, workflowStatus = START). TABLEAUX DES 6 APPLICATIONS : toutes les
  // colonnes du dossier FormSolution sont affichées (renderDynamicTable),
  // avec défilement horizontal sur une seule ligne. TOUS les dossiers sont
  // accessibles (pagination 100 lignes/page), le compteur = total et
  // l'export CSV couvre le jeu complet filtré (le PDF reste l'export
  // spécialisé Facturation, data-pdf-custom).
  initPaginatedDynamicTable({
    theadId: "thead-facturation",
    tbodyId: "tbody-facturation",
    searchInputId: "search-facturation",
    countId: "search-facturation-count",
    paginationId: "pagination-facturation",
    rows: getFacturationExportRows(),
    moduleKey: "facturation_principale",
    pageSize: 100,
    csvBtnId: "btn-facturation-csv",
    title: "Facturation",
    detailOptions: {
      getDetailRows: (row) => row.facturelignes,
      detailModuleKey: "facturelignes",
      drawerTitle: "Lignes de facture"
    }
  });

  // Bloc 6 — "Voyages à facturer" : voyages possédant au moins une action de
  // facturation (FACVOY / FACCMD / CLOVOY / CLOCMD) dans evenements[].Actions[]
  // ET absents de toutes les facturelignes (voir getVoyagesAFacturer).
  //
  // CORRECTIF PRODUCTION — source de données pour l'exclusion :
  //   L'ancienne logique utilisait `fact` (factures filtrées par période),
  //   ce qui excluait les factures hors de la période active. Un voyage
  //   facturé il y a plus de 7 jours (période par défaut) n'était pas
  //   retrouvé dans `facturelignes` et apparaissait à tort dans le tableau.
  //   On utilise désormais `factures_global` (TOUTES les factures, chargées
  //   sans filtre de période — voir formsolution.js) pour la vérification
  //   d'exclusion. Le fallback sur `fact` n'est conservé que si
  //   `factures_global` est vide/indisponible.
  //
  // Garde de chargement : si les données ne sont pas encore prêtes (API
  // en cours), on affiche un état de chargement au lieu de considérer
  // silencieusement que tous les voyages sont à facturer (point 12).
  const voyagesTous = getAllVoyages();
  const facturesExclusion = Store.data.factures_global || fact;

  // Logs de diagnostic temporaires (point 15) — à retirer après validation
  // en production.
  if (window.console && console.log) {
    console.log("[JTM Diagnostic] Nombre de voyages (période):", voyagesTous.length);
    console.log("[JTM Diagnostic] Nombre de factures (période):", fact.length);
    console.log("[JTM Diagnostic] Nombre de factures (global):", (Store.data.factures_global || []).length);
    const _diagSet = getVoyagesFacturesSet(facturesExclusion);
    console.log("[JTM Diagnostic] Identifiants facturés extraits:", _diagSet.size);
    console.log("[JTM Diagnostic] Échantillon identifiants:", [..._diagSet].slice(0, 5));
    if (voyagesTous.length > 0) {
      const _v0 = voyagesTous[0];
      console.log("[JTM Diagnostic] Premier voyage (champ):", {
        numero_voyage: _v0.numero_voyage,
        reference: _v0.reference,
        _source: _v0._source
      });
    }
    if (facturesExclusion.length > 0) {
      const _f0 = facturesExclusion[0];
      console.log("[JTM Diagnostic] Première facture (champs):", {
        reference: _f0.reference,
        _source: _f0._source,
        hasFacturelignes: !!(_f0.facturelignes || _f0.FactureLignes),
        typeFacturelignes: typeof (_f0.facturelignes || _f0.FactureLignes)
      });
      const _lignes = toArray(_f0.facturelignes || _f0.FactureLignes);
      if (_lignes.length > 0) {
        console.log("[JTM Diagnostic] Première ligne facture (champs):", {
          identifiant: _lignes[0].identifiant,
          Identifiant: _lignes[0].Identifiant,
          keys: Object.keys(_lignes[0]).slice(0, 10)
        });
      }
    }
  }

  const voyagesAFacturerRows = voyagesTous.length > 0
    ? sortDossiersRecents(
        filterValidRows(getVoyagesAFacturer(voyagesTous, facturesExclusion), "voyages_periode"),
        "voyages_periode"
      )
    : [];

  initPaginatedDynamicTable({
    theadId: "thead-voyages-a-facturer",
    tbodyId: "tbody-voyages-a-facturer",
    searchInputId: "search-voyages-a-facturer",
    countId: "search-voyages-a-facturer-count",
    paginationId: "pagination-voyages-a-facturer",
    rows: voyagesAFacturerRows,
    moduleKey: "voyages_a_facturer",
    pageSize: 100,
    csvBtnId: "btn-voyages-a-facturer-csv",
    pdfBtnId: "btn-voyages-a-facturer-pdf",
    title: "Voyages à facturer",
    detailOptions: { buildDetailHtml: buildVoyagesAFacturerDetailHtml, drawerTitle: "Détails du voyage" }
  });
}

/** Codes des actions de facturation rendant un voyage éligible au tableau
 * "Voyages à facturer" (recherche dans evenements[].Actions[], voir
 * getActionsChargesParCode). Exclusivement ces quatre codes. */
const VOYAGE_FACTURATION_CODES = ["FACVOY", "FACCMD", "CLOVOY", "CLOCMD"];

/**
 * Voyages pouvant encore être facturés. Nouvelle logique métier :
 *   - Éligibilité : le voyage possède au moins une action dont le code est
 *     FACVOY / FACCMD / CLOVOY / CLOCMD dans evenements[].Actions[] (repli
 *     evenements_preparation, casse insensible) — aucun critère de statut.
 *   - Exclusion : voyage déjà présent dans les facturelignes des factures
 *     actuellement chargées (logique existante getVoyagesFacturesSet, seule
 *     source de vérité pour "voyage facturé" — jamais voyage_concerne /
 *     facturee).
 * Un voyage n'apparaît qu'une seule fois, même s'il possède plusieurs actions
 * de facturation. Aucune donnée FormSolution n'est modifiée (lecture seule).
 */
function getVoyagesAFacturer(voyages, factures) {
  const voyagesFactures = getVoyagesFacturesSet(factures);
  return (voyages || []).filter(
    (voyage) =>
      getActionsChargesParCode([voyage], VOYAGE_FACTURATION_CODES).length > 0 &&
      !voyagesFactures.has(String(voyage.numero_voyage || "").trim().toLowerCase())
  );
}

/** Colonnes du tableau "INFORMATIONS DU VOYAGE" (détail au clic d'un voyage
 * à facturer), dans l'ordre EXACT demandé. Chaque colonne résout sa valeur
 * sur la ligne réelle du voyage via un matcher de clé normalisée (accents,
 * casse et ponctuation ignorés) — lecture seule des données FormSolution
 * existantes, aucune donnée inventée ; champ absent → "—". Types de
 * formatage identiques aux sous-tableaux Master/Detail existants (money /
 * number / date / ref / text). UNITÉ FACTURATION n'existant pas sous un nom
 * confirmé dans les données : variantes "unite*facturation" d'abord, repli
 * sur un champ "unite" simple. */
const VOYAGE_INFOS_COLUMNS = [
  {
    label: "VÉHICULE",
    match: (k) => (k.includes("vehicule") && k.includes("immat")) || k.includes("tracteur"),
    type: "ref"
  },
  { label: "NUMERO BORDEREAU", match: (k) => k.includes("bordereau"), type: "ref" },
  { label: "N° VOYAGE", match: (k) => k.includes("numero") && k.includes("voyage"), type: "ref" },
  { label: "QUANTITÉ", match: (k) => k.includes("quantite"), type: "number", numeric: true },
  {
    label: "PRIX UNITAIRE",
    match: (k) => k.includes("prix") && k.includes("unit"),
    type: "money",
    numeric: true
  },
  {
    label: "MONTANT VOYAGE",
    match: (k) => k.includes("montant") && k.includes("voyage"),
    type: "money",
    numeric: true
  },
  {
    label: "UNITÉ FACTURATION",
    match: (k) => k.includes("unite") && k.includes("factur"),
    fallbackMatch: (k) => k === "unite",
    type: "text"
  },
  { label: "DATE CHARGEMENT", match: (k) => k.includes("date") && k.includes("chargement"), type: "date" },
  { label: "LIEU CHARGEMENT", match: (k) => k.includes("lieu") && k.includes("chargement"), type: "text" },
  { label: "DATE LIVRAISON", match: (k) => k.includes("date") && k.includes("livraison"), type: "date" },
  { label: "LIEU LIVRAISON", match: (k) => k.includes("lieu") && k.includes("livraison"), type: "text" },
  { label: "MARCHANDISE", match: (k) => k.includes("marchandise"), type: "text" }
];

/**
 * Résout la clé RÉELLE d'un champ du voyage pour une colonne d'informations :
 * 1re passe — matcher principal hors variantes techniques (*_effectif,
 * *_effective, *_precision, ex. date_livraison_effective) ; 2e passe —
 * matcher principal sur toute variante ; 3e passe — matcher de repli
 * (fallbackMatch, ex. "unite" seul pour UNITÉ FACTURATION). Retourne la clé
 * d'origine trouvée (lecture de valeur garantie), sinon undefined.
 */
function resolveVoyageInfoKey(voyage, col) {
  const keys = Object.keys(voyage || {});
  const technical = /(effectif|effective|precision)/;
  return (
    keys.find((k) => col.match(normalizeCommandeKey(k)) && !technical.test(k.toLowerCase())) ||
    keys.find((k) => col.match(normalizeCommandeKey(k))) ||
    (col.fallbackMatch ? keys.find((k) => col.fallbackMatch(normalizeCommandeKey(k))) : undefined)
  );
}

/** Valeur affichée d'une cellule du tableau INFORMATIONS DU VOYAGE : mêmes
 * règles de formatage que les tableaux existants (formatMoney/formatNumber/
 * formatDate, objets FormSolution réduits à leur texte utile via
 * extractObjectText, valeurs manquantes "—" — jamais undefined/null). */
function formatVoyageInfoCellValue(col, raw) {
  if (raw === undefined || raw === null || raw === "") return "—";
  let value = raw;
  if (value && typeof value === "object") value = extractObjectText(value);
  if (value === undefined || value === null || value === "") return "—";
  if (col.type === "money") return formatMoney(parseAmount(value)) || String(value);
  if (col.type === "number") {
    const hasDecimal = String(value).replace(",", ".").includes(".");
    return formatNumber(parseAmount(value), hasDecimal ? 2 : 0) ?? String(value);
  }
  if (col.type === "date") return formatDate(value) || String(value);
  return String(value);
}

/** Tableau "INFORMATIONS DU VOYAGE" du détail d'un voyage à facturer :
 * 12 colonnes fixes dans l'ordre demandé, UNE SEULE ligne construite depuis
 * le voyage cliqué (jamais un autre voyage ni des données générales).
 * Réutilise exactement les classes des sous-tableaux Master/Detail existants
 * (.detail-table-wrap / .data-table, .ref, .mono, .cell-num et alignement
 * numérique d'en-tête) — design identique, responsive compris. */
function buildVoyageInfosTableHtml(voyage) {
  const theadHtml = `<tr>${VOYAGE_INFOS_COLUMNS.map(
    (col) => `<th${col.numeric ? ' class="cell-num"' : ""}>${col.label}</th>`
  ).join("")}</tr>`;
  const cellsHtml = VOYAGE_INFOS_COLUMNS.map((col) => {
    const key = resolveVoyageInfoKey(voyage, col);
    const raw = key !== undefined ? voyage[key] : undefined;
    const val = formatVoyageInfoCellValue(col, raw);
    const cls =
      col.type === "ref"
        ? ' class="ref"'
        : col.type === "date"
          ? ' class="mono"'
          : col.type === "money" || col.type === "number"
            ? ' class="mono cell-num"'
            : "";
    return `<td${cls}>${val}</td>`;
  }).join("");
  return (
    `<div class="detail-title">INFORMATIONS DU VOYAGE</div>` +
    `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody><tr>${cellsHtml}</tr></tbody></table></div>`
  );
}

/** Section "CHARGES À FACTURER" du détail : simple titre ajouté AU-DESSUS du
 * tableau EXISTANT des motifs facturables (buildMotifsTableHtml) — logique,
 * données, calculs, colonnes et message vide strictement inchangés. */
function buildChargesAFacturerSectionHtml(motifs) {
  return `<div class="detail-title">CHARGES À FACTURER</div>` + buildMotifsTableHtml(motifs);
}

/** Détail Master/Detail d'un voyage à facturer au clic : 1) INFORMATIONS DU
 * VOYAGE (tableau 12 colonnes ci-dessus, données du voyage cliqué) puis
 * 2) CHARGES À FACTURER (tableau existant des Motifs des actions DECARG dont
 * facturer_client = "Oui" — jamais les charges DECARG — logique inchangée). */
function buildVoyagesAFacturerDetailHtml(voyage) {
  const motifs = [];
  getActionsChargesParCode([voyage], ["DECARG"]).forEach((action) => {
    getMotifsFacturables(action).forEach((m) => motifs.push(m));
  });
  return buildVoyageInfosTableHtml(voyage) + buildChargesAFacturerSectionHtml(motifs);
}

/* ───────── Guérite ───────── */

function renderGuerite() {
  const gue = Store.data.guerite || [];
  const veh = new Set(
    gue.map((r) => r.vehicule_immatriculation || r.immatriculation_tracteur || "").filter(Boolean)
  );
  // KPI Entrées / Sorties — référence EXCLUSIVE au champ `statut` (voir
  // isGueriteEntree / isGueriteSortie dans metrics.js). Les drill-downs
  // utilisent exactement les mêmes jeux filtrés que les KPI : le nombre
  // affiché est toujours égal au nombre de lignes de la liste détaillée.
  const entreesRows = gue.filter(isGueriteEntree);
  const sortiesRows = gue.filter(isGueriteSortie);
  const entrees = entreesRows.length;
  const sorties = sortiesRows.length;

  fillKpiGrid("kpi-guerite", [
    {
      label: "Sorties",
      value: formatNumber(sorties),
      icon: "bi-box-arrow-right",
      variant: "warning",
      drilldown: registerKpiDrilldown("guerite-sorties", "Sorties", sortiesRows, "guerite")
    },
    {
      label: "Entrées",
      value: formatNumber(entrees),
      icon: "bi-box-arrow-in-right",
      variant: "success",
      drilldown: registerKpiDrilldown("guerite-entrees", "Entrées", entreesRows, "guerite")
    },
    { label: "Véhicules distincts", value: formatNumber(veh.size), icon: "bi-truck", variant: "primary", drilldown: registerKpiDrilldown("guerite-vehicules", "Véhicules distincts", Array.from(new Map(gue.map((r) => [r.immatriculation_tracteur || r.vehicule_immatriculation || r.reference, r])).values()).map((r) => ({ immatriculation: r.immatriculation_tracteur || r.vehicule_immatriculation || "—", matricule: r.chauffeur_matricule || "—", chauffeur: r.chauffeur_nom || r.chauffeur || "—" })), null, [{ key: "immatriculation", label: "Immatriculation Tracteur", type: "ref" }, { key: "matricule", label: "Matricule Chauffeur" }, { key: "chauffeur", label: "Chauffeur" }]) }
  ]);

  // Graphique "Mouvements par jour" : deux séries groupées par date, Entrées
  // (vert KPI) et Sorties (orange KPI), en réutilisant EXACTEMENT les mêmes
  // règles que les KPI ci-dessus (isGueriteEntree / isGueriteSortie dans
  // metrics.js) : la somme de chaque série égale le KPI correspondant sur la
  // période. Tous les jours présents dans Store.data.guerite (déjà filtré par
  // la période sélectionnée côté serveur) sont affichés — pas de fenêtre
  // fixe de 7 jours.
  const byDay = {};
  gue.forEach((r) => {
    const d = dateKey(r.lastUpdate || r.date_sortie || "");
    if (!d) return;
    if (!byDay[d]) byDay[d] = { entrees: 0, sorties: 0 };
    if (isGueriteEntree(r)) byDay[d].entrees += 1;
    if (isGueriteSortie(r)) byDay[d].sorties += 1;
  });
  const days = Object.keys(byDay).sort();
  createBarChart(
    "chart-guerite",
    days.length ? days.map((d) => d.slice(5).split("-").join("/")) : ["—"],
    [
      barDataset("Entrées", days.length ? days.map((d) => byDay[d].entrees) : [0], CHART_COLORS.success),
      barDataset("Sorties", days.length ? days.map((d) => byDay[d].sorties) : [0], CHART_COLORS.warning)
    ],
    {
      plugins: {
        legend: { display: true, position: "bottom" },
        tooltip: {
          callbacks: {
            title: (items) => (items.length ? formatDate(days[items[0].dataIndex]) || "" : "")
          }
        }
      }
    }
  );

  initPaginatedDynamicTable({
    theadId: "thead-guerite",
    tbodyId: "tbody-guerite",
    searchInputId: "search-guerite",
    countId: "search-guerite-count",
    paginationId: "pagination-guerite",
    rows: sortDossiersRecents(filterValidRows(gue, "guerite"), "guerite"),
    moduleKey: "guerite",
    pageSize: 100,
    csvBtnId: "btn-guerite-csv",
    pdfBtnId: "btn-guerite-pdf",
    title: "Guérite",
    detailOptions: { buildDetailHtml: buildGueriteMaterielDetailHtml, drawerTitle: "Matériels du mouvement" }
  });
}

/** Matériels d'un mouvement de guérite (`Materiel`), fusionnés en UN SEUL
 * tableau : les éléments de `Materiel.Vehicule` d'abord (catégorie
 * "Véhicule"), puis ceux de `Materiel.Arrimage` (catégorie "Arrimage").
 * Lecture insensible à la casse des clés (getFieldCI). Aucun matériel n'est
 * codé en dur : tout ce que FormSolution renvoie apparaît automatiquement,
 * dans l'ordre renvoyé. Retourne [] si Materiel est absent ou ne contient
 * aucune liste exploitable. La donnée source n'est jamais modifiée.
 */
function getGueriteMaterielItems(row) {
  const materiel = getFieldCI(row, "materiel");
  if (!materiel || typeof materiel !== "object") return [];
  const items = [];
  [["vehicule", "Véhicule"], ["arrimage", "Arrimage"]].forEach(([key, categorie]) => {
    const list = getFieldCI(materiel, key);
    if (!Array.isArray(list)) return;
    list.forEach((m) => {
      if (m && typeof m === "object") items.push({ categorie, ...m });
    });
  });
  return items;
}

/** Détail Master/Detail d'un mouvement de guérite au clic : UN SEUL tableau
 * "Matériels du mouvement", colonnes exactes Catégorie | Matériel | Sortie |
 * Quantité sortie | Entrée | Quantité entrée, réutilisant les classes
 * .detail-title / .detail-table-wrap / .data-table du Master/Detail existant
 * (mêmes couleurs, polices, espacements, responsive — défilement horizontal).
 * Quantités absentes/null/NaN → "—" (jamais undefined/null/NaN). Aucun
 * matériel → message dédié, pas de tableau vide.
 */
function buildGueriteMaterielDetailHtml(row) {
  const items = getGueriteMaterielItems(row);
  if (!items.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucun matériel enregistré pour ce mouvement.</p></div>`;
  }
  const fmtQte = (v) =>
    v === undefined || v === null || v === "" || (typeof v === "number" && !Number.isFinite(v)) ? "—" : String(v);
  const fmtOuiNon = (v) => (v === undefined || v === null || v === "") ? "—" : String(v);
  // Convention numérique globale : les colonnes de quantités sont numériques
  // par définition (3e élément du tuple) → alignées à droite (.cell-num),
  // y compris dans ce sous-tableau imbriqué.
  const columns = [
    ["Catégorie", (m) => fmtOuiNon(m.categorie)],
    ["Matériel", (m) => fmtOuiNon(m.nom)],
    ["Sortie", (m) => fmtOuiNon(m.sorti)],
    ["Quantité sortie", (m) => fmtQte(m.quantite_sortie), true],
    ["Entrée", (m) => fmtOuiNon(m.entre)],
    ["Quantité entrée", (m) => fmtQte(m.quantite_entree), true]
  ];
  const theadHtml = `<tr>${columns
    .map(([h, , numeric]) => `<th${numeric ? ' class="cell-num"' : ""}>${h}</th>`)
    .join("")}</tr>`;
  const tbodyHtml = items
    .map(
      (m) =>
        `<tr>${columns
          .map(([, get, numeric]) => `<td${numeric ? ' class="cell-num"' : ""}>${get(m)}</td>`)
          .join("")}</tr>`
    )
    .join("");
  return (
    `<div class="detail-title">MATÉRIELS DU MOUVEMENT</div>` +
    `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody>${tbodyHtml}</tbody></table></div>`
  );
}

/* ───────── Caisse ───────── */

/** Lecture d'un champ, insensible à la casse de la clé (les dossiers
 * FormSolution mélangent parfois casse). Retourne undefined si absent. */
function getFieldCI(obj, key) {
  if (!obj || typeof obj !== "object") return undefined;
  const found = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  return found !== undefined ? obj[found] : undefined;
}

/** Lignes de motifs d'une opération de caisse (`infos_motifs`). Gère toutes
 * les formes possibles côté FormSolution : tableau, chaîne JSON, objet-index
 * (valeurs utilisées) — et retourne [] pour null/absent/illisible. */
function getInfosMotifsCaisse(op) {
  let raw = getFieldCI(op, "infos_motifs");
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      return [];
    }
  }
  if (Array.isArray(raw)) return raw.filter((m) => m && typeof m === "object");
  if (raw && typeof raw === "object") return Object.values(raw).filter((m) => m && typeof m === "object");
  return [];
}

/** Détail Master/Detail d'une opération de caisse : UN SEUL tableau MOTIFS,
 * 100% dynamique (colonnes déduites des champs réellement présents dans
 * infos_motifs[]), précédé d'un simple titre. Aucun bloc d'informations de
 * l'opération. buildDetailTableHtml() gère le cas vide ("Aucun motif
 * disponible") et les champs manquants ("—"). */
function buildCaisseMotifsDetailHtml(op) {
  const motifs = getInfosMotifsCaisse(op);
  const columns = collectDynamicColumns(motifs, "caisse_infos_motifs");
  return (
    `<div class="detail-title">MOTIFS</div>` +
    buildDetailTableHtml(motifs, columns, "caisse_infos_motifs", "Aucun motif disponible")
  );
}

function renderCaisse() {
  const caisse = Store.data.caisse || [];
  // Encaissements / Décaissements : réutilisation stricte de getCaisseTotals()
  // (même fonction que la carte de synthèse du tableau de bord).
  const { encaissements, decaissements } = getCaisseTotals();
  const nbEncaissements = countCaisseEncaissements(caisse);
  const nbDecaissements = countCaisseDecaissements(caisse);
  const nbExecutees = countCaisseOperationsExecutees(caisse);
  const nbValideesNonExecutees = countCaisseOperationsValideesNonExecutees(caisse);

  fillKpiGrid("kpi-caisse", [
    {
      label: "Encaissements",
      value: formatMoney(encaissements),
      icon: "bi-arrow-down-circle",
      variant: "success",
      hint: `${formatNumber(nbEncaissements)} opération${nbEncaissements > 1 ? "s" : ""}`,
      drilldown: registerKpiDrilldown("caisse-encaissements", "Encaissements", caisse.filter((r) => isCaisseExecutee(r) && isCaisseVersement(r)), "caisse")
    },
    {
      label: "Décaissements",
      value: formatMoney(decaissements),
      icon: "bi-arrow-up-circle",
      variant: "danger",
      hint: `${formatNumber(nbDecaissements)} opération${nbDecaissements > 1 ? "s" : ""}`,
      drilldown: registerKpiDrilldown("caisse-decaissements", "Décaissements", caisse.filter((r) => isCaisseExecutee(r) && isCaissePaiement(r)), "caisse")
    },
    { label: "Opérations exécutées", value: formatNumber(nbExecutees), icon: "bi-check2-all", variant: "primary", drilldown: registerKpiDrilldown("caisse-executees", "Opérations exécutées", caisse.filter(isCaisseExecutee), "caisse") },
    { label: "Opérations validées non exécutées", value: formatNumber(nbValideesNonExecutees), icon: "bi-hourglass-split", variant: "warning", drilldown: registerKpiDrilldown("caisse-attente", "Opérations validées non exécutées", caisse.filter((r) => !isCaisseExecutee(r)), "caisse") }
  ]);

  const dayMapEnc = {};
  const dayMapDec = {};
  caisse.filter(isCaisseExecutee).forEach((r) => {
    const d = dateKey(r.lastUpdate || r.dateOperation || "");
    if (!d) return;
    if (isCaisseVersement(r)) dayMapEnc[d] = (dayMapEnc[d] || 0) + parseAmount(r.montant);
    else dayMapDec[d] = (dayMapDec[d] || 0) + parseAmount(r.montant);
  });
  const labels = Array.from(new Set([...Object.keys(dayMapEnc), ...Object.keys(dayMapDec)]))
    .sort()
    .slice(-7);
  createBarChart("chart-caisse", labels.length ? labels.map((d) => d.substring(5)) : ["—"], [
    barDataset(
      "Encaissements",
      labels.length ? labels.map((d) => dayMapEnc[d] || 0) : [0],
      CHART_COLORS.success
    ),
    barDataset(
      "Décaissements",
      labels.length ? labels.map((d) => dayMapDec[d] || 0) : [0],
      CHART_COLORS.danger
    )
  ]);

  initPaginatedDynamicTable({
    theadId: "thead-caisse",
    tbodyId: "tbody-caisse",
    searchInputId: "search-caisse",
    countId: "search-caisse-count",
    paginationId: "pagination-caisse",
    rows: sortDossiersRecents(filterValidRows(caisse, "caisse"), "caisse"),
    moduleKey: "caisse_principale",
    pageSize: 100,
    csvBtnId: "btn-caisse-csv",
    pdfBtnId: "btn-caisse-pdf",
    title: "Caisse",
    detailOptions: { buildDetailHtml: buildCaisseMotifsDetailHtml, drawerTitle: "Motifs" }
  });
}

/* ───────── Voyage ───────── */

/**
 * Charges/opérations financières d'un voyage (tableau imbriqué de la Liste
 * des voyages). Seule règle métier fixe : les CODES d'action éligibles
 * ci-dessous. Les COLONNES du tableau imbriqué ne sont PAS codées en dur :
 * elles sont déduites dynamiquement des champs réellement renvoyés par la
 * Vue FormSolution pour ces actions (voir collectDynamicColumns,
 * moduleKey "voyage_charges" dans tables.js).
 */
const VOYAGE_CHARGES_CODES = ["ETAFMCHF", "ETAFMACHF", "DECARG", "CARBVEH"];

/** Lecture des événements d'un voyage : `evenements` en priorité, repli sur
 * `evenements_preparation` (déjà utilisé par le Master/Detail "Voyages à
 * facturer"). Lecture seule, insensible à la casse — aucune écriture. */
function getEvenementsVoyage(voyage) {
  const evenements = getNestedArrayCI(voyage, "evenements");
  if (evenements.length) return evenements;
  return getNestedArrayCI(voyage, "evenements_preparation");
}

/**
 * Toutes les occurrences des actions dont le code appartient à `codes`,
 * parmi TOUS les événements de TOUS les voyages passés (aucun find(),
 * aucune déduplication). Chaque ligne est une copie de l'action (les
 * données FormSolution ne sont jamais modifiées), enrichie de la phase et
 * de la date de l'événement UNIQUEMENT si l'action ne les renseigne pas
 * déjà. Lecture seule et tolérante : champ absent / null / vide ignoré.
 */
function getActionsChargesParCode(voyages, codes) {
  const rows = [];
  (voyages || []).forEach((voyage) => {
    getEvenementsVoyage(voyage).forEach((ev) => {
      getNestedArrayCI(ev, "Actions").forEach((action) => {
        if (!action || typeof action !== "object") return;
        const code = String(action.code || "").trim().toUpperCase();
        if (!codes.includes(code)) return;
        rows.push({
          ...action,
          code,
          phase: action.phase ?? ev?.phase ?? ev?.nom ?? ev?.libelle ?? "",
          date: action.date ?? ev?.date ?? ev?.date_action ?? ev?.date_heure ?? ""
        });
      });
    });
  });
  return rows;
}

/** Actions ETAFMCHF / ETAFMACHF / DECARG / CARBVEH d'un voyage (tableau
 * imbriqué de la Liste des voyages). Voir getActionsChargesParCode. */
function getActionsChargesVoyage(voyage) {
  return getActionsChargesParCode([voyage], VOYAGE_CHARGES_CODES);
}

/**
 * Motifs FACTURABLES (facturer_client = "Oui", réutilisation de
 * getMotifsFacturables) de toutes les actions DECARG des voyages passés.
 * Chaque ligne est une copie du motif enrichie du contexte de l'action
 * (code / phase / date) — aucune donnée FormSolution modifiée.
 */
function getMotifsFacturablesVoyages(voyages) {
  const rows = [];
  getActionsChargesParCode(voyages, ["DECARG"]).forEach((action) => {
    getMotifsFacturables(action).forEach((motif) => {
      rows.push({ ...motif, code: action.code, phase: action.phase, date: action.date });
    });
  });
  return rows;
}

/** KPI "Charges financières" = Σ `montant` des actions ETAFMCHF + ETAFMACHF
 * + DECARG de la période. Champ absent / null / vide compté comme 0. */
function sumMontantChargesFinancieres(voyages) {
  return getActionsChargesParCode(voyages, ["ETAFMCHF", "ETAFMACHF", "DECARG"])
    .reduce((s, a) => s + parseAmount(a.montant), 0);
}

/** KPI "Charge en volume de carburant" = Σ `volume_carburant` des actions
 * CARBVEH de la période. Champ absent / null / vide compté comme 0. */
/**
 * KPI "Charge en volume de carburant" = carburant réellement servi
 * (exécuté) pour les voyages, et non la quantité demandée par l'action
 * CARBVEH : litres des passages à la pompe du parc (Execution, Execution2)
 * et des fiches route des ordres de carburation rattachés au voyage
 * (carburation.Demande.numero_voyage), ordres rejetés exclus. Mêmes règles
 * de litres que le rapport de consommation (carburation-rapport.js).
 * Une ligne par passage ou fiche : c'est aussi le détail du KPI.
 */
function getCarburantExecuteVoyages(voyages) {
  const nums = new Set((voyages || []).map((v) => String(v.numero_voyage || v.reference || "").trim()).filter(Boolean));
  if (!nums.size) return [];
  const seen = new Set();
  const rows = [];
  [...(Store.data.carburation_execution || []), ...(Store.data.carburation || [])].forEach((d) => {
    const c = d && d.carburation;
    if (!c || !c.Demande) return;
    const key = d.uuid || d.fileName || d.name || JSON.stringify(c.Demande);
    if (seen.has(key)) return;
    seen.add(key);
    const voyage = String(c.Demande.numero_voyage || "").trim();
    if (!voyage || !nums.has(voyage)) return;
    if (normalizeExploitationStatus(c.statut).startsWith("REJET")) return;
    const base = { voyage, ordre: d.fileName || d.name || "", statut_ordre: c.statut || "", quantite_ordonnee: rapportNumber(c.Demande.quantite) };
    [buildPassagePompe(d, c.Execution, 1), buildPassagePompe(d, c.Execution2, 2)].filter(Boolean).forEach((p) => {
      rows.push({ ...base, date: p.date, vehicule: p.vehicule, origine: "Pompe du parc", lieu: "", executant: p.executant, litres: p.litres });
    });
    buildFichesRoute(d).forEach((f) => {
      rows.push({ ...base, date: f.date, vehicule: f.vehicule, origine: "Fiche route", lieu: [f.partenaire, f.lieu].filter(Boolean).join(" · "), executant: "", litres: f.litres });
    });
  });
  return rows.filter((r) => r.litres > 0);
}

function sumVolumeCarburantVoyages(voyages) {
  return getCarburantExecuteVoyages(voyages).reduce((s, r) => s + r.litres, 0);
}

/**
 * KPI "Charges à facturer" = Σ `Motifs[].montant` des actions DECARG dont
 * `facturer_client = "Oui"`. N'utilise JAMAIS DECARG.montant ni
 * DECARG.montant_decaisse_facture : uniquement les motifs facturables.
 */
function sumChargesAFacturerVoyages(voyages) {
  return getMotifsFacturablesVoyages(voyages).reduce((s, m) => s + parseAmount(m.montant), 0);
}

/* Colonnes fixes des vues détaillées "Chauffeurs mobilisés" / "Véhicules
 * mobilisés" (KPI du module Voyage). Les lignes proviennent de
 * computeVoyageChauffeurStats / computeVoyageVehiculeStats (même dataset
 * que la liste des voyages), donc le nombre de lignes uniques affichées
 * est TOUJOURS égal à la valeur du KPI. */
const VOYAGE_CHAUFFEUR_COLUMNS = [
  { key: "nom", label: "Chauffeur", type: "ref" },
  { key: "matricule", label: "Matricule", type: "mono" },
  { key: "fonction", label: "Fonction" },
  { key: "voyages", label: "Nombre de voyages", type: "mono", numeric: true }
];
const VOYAGE_VEHICULE_COLUMNS = [
  { key: "immatriculation", label: "Immatriculation", type: "ref" },
  { key: "categorie", label: "Catégorie", type: "badge" },
  { key: "identifiant", label: "Identifiant", type: "ref" },
  { key: "chassis", label: "Châssis", type: "mono" },
  { key: "marque", label: "Marque" },
  { key: "modele", label: "Modèle" },
  { key: "voyages", label: "Nombre de voyages", type: "mono", numeric: true }
];

/**
 * ─────────────────────────────────────────────────────────────────────
 * Liste des voyages — Master/Detail à TROIS niveaux imbriqués :
 *   Voyage → Événements → Actions → Motifs.
 * Contrairement à getActionsChargesVoyage (filtré sur 4 codes précis,
 * conservé tel quel pour les 3 KPI "Charges" ci-dessus), cette vue
 * imbriquée affiche TOUS les événements et TOUTES les actions de chaque
 * voyage, sans filtre de code. Réutilise exactement les composants
 * Master/Detail existants (.row-clickable/.row-detail/.detail-table-wrap/
 * .data-table, bindMasterDetailToggle, getNestedArrayCI/getNestedObjectCI,
 * getEvenementsVoyage) — aucune donnée FormSolution modifiée, lecture
 * seule. N'affecte ni les colonnes, ni les filtres, ni la pagination, ni
 * le tri, ni l'export du tableau PRINCIPAL des voyages : seul le contenu
 * de la ligne développée change (detailOptions.buildDetailHtml).
 * ─────────────────────────────────────────────────────────────────────
 */

/** Colonnes du tableau ÉVÉNEMENTS (niveau 2), dans l'ordre demandé :
 * Code, Nom, Description, Date, Lieu. La colonne "Montant décaissé" est
 * retirée de l'AFFICHAGE uniquement (la donnée FormSolution reste intacte
 * en arrière-plan et les calculs KPI ne changent pas). */
const EVENEMENT_COLUMNS = [
  { key: "code", label: "Code", cls: "ref" },
  { key: "nom", label: "Nom" },
  { key: "description", label: "Description" },
  { key: "date", label: "Date", type: "date", cls: "mono" },
  { key: "lieu", label: "Lieu" }
];

/**
 * Colonnes du tableau ACTIONS (niveau 3) — GÉNÉRATION DYNAMIQUE.
 * Seules colonnes fixes obligatoires : CODE → NOM → DESCRIPTION (toujours
 * les trois premières, dans cet ordre). La colonne "Validation requise"
 * n'est plus affichée (la donnée FormSolution reste intacte en
 * arrière-plan : seule sa colonne disparaît). Tous les autres champs sont
 * détectés automatiquement à partir des données réelles de CHAQUE action :
 * une action ne reçoit que les colonnes qu'elle possède réellement (jamais
 * de colonne artificielle remplie de "—"), et deux actions d'un même
 * événement peuvent donc avoir des structures de tableau différentes,
 * sans aucune modification manuelle du code si de nouveaux champs
 * apparaissent côté FormSolution.
 */
const ACTION_FIXED_COLUMN_KEYS = ["code", "nom", "description"];

/** Clés jamais proposées comme colonnes dynamiques : "validation_requise"
 * (retirée de l'affichage sur demande), les tableaux structurels imbriqués
 * ("Motifs" — rendus par leur propre niveau 4 — et "Actions") et champs
 * techniques internes. L'objet "Beneficiaire" est traité à part : il est
 * affiché via la colonne virtuelle "__beneficiaire" (formatBeneficiaireCell),
 * comme avant — jamais "[object Object]". */
const ACTION_EXCLUDED_COLUMN_KEYS = new Set([
  "validation_requise",
  "motifs",
  "actions",
  "_module",
  "_source"
]);

/** Un champ ne devient une colonne dynamique que s'il existe réellement
 * avec une valeur exploitable : undefined/null/"" et objets/tableaux vides
 * sont ignorés (aucune colonne fantôme). Une valeur `false` ou `0` reste
 * une vraie valeur et conserve sa colonne. */
function hasDisplayableActionValue(value) {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/**
 * Colonnes d'affichage d'une action DONNÉE : CODE, NOM, DESCRIPTION
 * d'abord, puis chaque autre champ présent sur l'objet, dans l'ordre des
 * données reçues (label humanisé + type déduit réutilisant les conventions
 * des tableaux dynamiques existants : humanizeFieldKey/inferDynamicCellType).
 * Aucune liste de champs codée en dur : la logique reste valable pour toute
 * action future possédant de nouveaux champs.
 */
function getActionDisplayColumns(action) {
  const columns = [
    { key: "code", label: "Code", cls: "ref" },
    { key: "nom", label: "Nom" },
    { key: "description", label: "Description" }
  ];
  if (!action || typeof action !== "object") return columns;
  const seen = new Set(ACTION_FIXED_COLUMN_KEYS);
  Object.keys(action).forEach((rawKey) => {
    const key = rawKey.toLowerCase();
    if (seen.has(key) || ACTION_EXCLUDED_COLUMN_KEYS.has(key)) return;
    if (!hasDisplayableActionValue(action[rawKey])) return;
    seen.add(key);
    if (key === "beneficiaire") {
      columns.push({ key: "__beneficiaire", label: "Bénéficiaire", virtual: true });
      return;
    }
    columns.push({
      key: rawKey,
      label: humanizeFieldKey(rawKey),
      type: inferDynamicCellType(rawKey)
    });
  });
  return columns;
}

/** Valeur d'une cellule dynamique d'action : délègue à formatNestedCellValue
 * (dates/montants/"—"/Oui-Non…) et gère proprement les structures complexes
 * (objets → texte utile via extractObjectText ; tableaux → valeurs extraites
 * jointes par ", ") — jamais "undefined"/"[object Object]"/erreur JS. */
function formatActionCellValue(value, type) {
  if (value !== null && typeof value === "object") {
    const parts = (Array.isArray(value) ? value : [value])
      .map((v) => (v !== null && typeof v === "object" ? extractObjectText(v) : v))
      .filter((v) => v !== undefined && v !== null && v !== "");
    return parts.length ? parts.join(", ") : "—";
  }
  return formatNestedCellValue(value, type);
}

/** Classe CSS d'une cellule dynamique d'action — mêmes conventions que le
 * reste de l'application (refs, dates mono, montants/numériques alignés à
 * droite, détection numérique par type réel de la donnée). */
function getActionColumnCellCls(col, value) {
  switch (col.type) {
    case "ref":
      return "ref";
    case "date":
      return "mono";
    case "money":
    case "litres":
    case "number":
      return "mono cell-num";
    default:
      return isNumericData(value) ? "cell-num" : "";
  }
}

/** Colonnes du tableau MOTIFS (niveau 4), dans l'ordre demandé. Convention
 * numérique globale : quantité/prix/montant alignés à droite (cls "cell-num"). */
const MOTIF_FULL_COLUMNS = [
  { key: "designation", label: "Désignation" },
  { key: "quantite", label: "Quantité", type: "number", cls: "mono cell-num" },
  { key: "code", label: "Code", cls: "ref" },
  { key: "groupe", label: "Groupe" },
  { key: "reference", label: "Référence", cls: "ref" },
  { key: "prix_unitaire", label: "Prix unitaire", type: "money", cls: "mono cell-num" },
  { key: "montant", label: "Montant", type: "money", cls: "mono cell-num" },
  { key: "unite", label: "Unité" }
];

/** Formatage générique d'une cellule des tableaux Événements/Actions/Motifs
 * imbriqués : jamais "undefined"/"null"/"[object Object]", dates et
 * montants au format déjà utilisé partout dans JTrucks Monitor. */
function formatNestedCellValue(value, type) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (type === "bool") return isFacturerClientOui(value) || value === true ? "Oui" : "Non";
  if (type === "date") return formatDate(value) || String(value);
  if (type === "money") {
    const n = parseAmount(value);
    return formatMoney(n) || String(value);
  }
  if (type === "number") {
    const n = parseAmount(value);
    const hasDecimal = String(value).replace(",", ".").includes(".");
    return formatNumber(n, hasDecimal ? 2 : 0) ?? String(value);
  }
  if (typeof value === "object") return "—";
  return String(value);
}

/** Affichage lisible du Bénéficiaire (objet Nature/Matricule/Nom/Fonction) —
 * jamais "[object Object]". Champ manquant → "—". */
function formatBeneficiaireCell(action) {
  const b = getNestedObjectCI(action, "Beneficiaire");
  if (!b || !Object.keys(b).length) return "—";
  const nom = b.nom || "—";
  const fonction = b.fonction || "—";
  const matricule = b.matricule || "—";
  return `<div class="beneficiaire-cell">
      <div class="beneficiaire-cell__nom">${nom}</div>
      <div class="beneficiaire-cell__meta">${fonction} · Matricule ${matricule}</div>
    </div>`;
}

/** Tableau niveau 4 (Motifs d'une action) — lecture seule, jamais cliquable
 * (dernier niveau de la hiérarchie). Non affiché si l'action n'a aucun motif
 * (voir buildActionsFullTableHtml). */
function buildMotifsFullTableHtml(motifs) {
  if (!motifs.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucun motif disponible</p></div>`;
  }
  const theadHtml = `<tr>${MOTIF_FULL_COLUMNS.map((c) => `<th>${c.label}</th>`).join("")}</tr>`;
  const tbodyHtml = motifs
    .map((m) => {
      const cells = MOTIF_FULL_COLUMNS.map((c) => {
        const cls = c.cls ? ` class="${c.cls}"` : "";
        return `<td${cls}>${formatNestedCellValue(m?.[c.key], c.type)}</td>`;
      }).join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody>${tbodyHtml}</tbody></table></div>`;
}

/**
 * Tableau d'UNE action (niveau 3) — chaque action possède son PROPRE
 * sous-tableau, dont les colonnes sont adaptées à ses champs réels (voir
 * getActionDisplayColumns). La ligne est cliquable/dépliable uniquement si
 * l'action possède au moins un motif ; sinon la ligne reste simple, sans
 * icône d'expansion inutile. Le niveau 4 Motifs reste inchangé.
 */
function buildActionTableHtml(action) {
  const columns = getActionDisplayColumns(action);
  const motifs = getNestedArrayCI(action, "Motifs");
  const hasMotifs = motifs.length > 0;
  const theadHtml = `<tr>${columns.map((c) => `<th>${c.label}</th>`).join("")}</tr>`;
  const cells = columns
    .map((c, i) => {
      const icon = hasMotifs && i === 0 ? `<span class="row-expand-icon" aria-hidden="true"></span>` : "";
      const cls = c.cls || getActionColumnCellCls(c, c.virtual ? undefined : action?.[c.key]);
      const classAttr = cls ? ` class="${cls}"` : "";
      let content;
      if (c.virtual) {
        content = formatBeneficiaireCell(action);
      } else if (c.type === "badge") {
        content = badgeHtml(formatActionCellValue(action?.[c.key], c.type));
      } else {
        content = formatActionCellValue(action?.[c.key], c.type);
      }
      return `<td${classAttr}>${icon}${content}</td>`;
    })
    .join("");

  let tbodyHtml;
  if (!hasMotifs) {
    tbodyHtml = `<tr>${cells}</tr>`;
  } else {
    const motifsHtml = buildMotifsFullTableHtml(motifs);
    tbodyHtml =
      `<tr class="row-clickable">${cells}</tr>` +
      `<tr class="row-detail"><td colspan="${columns.length}">${motifsHtml}</td></tr>`;
  }
  return `<thead>${theadHtml}</thead><tbody>${tbodyHtml}</tbody>`;
}

/**
 * Tableau niveau 3 (Actions d'un événement) — TOUTES les actions de
 * l'événement (aucun filtre de code, contrairement à getActionsChargesVoyage).
 * Les actions n'ayant pas toutes les mêmes champs, chaque action est rendue
 * dans son propre tableau (.data-table/.detail-table-wrap identiques au
 * design existant) avec ses propres colonnes ; bindVoyageNestedToggles
 * branche déjà le dépliage sur chaque tbody généré. Une action sans motif
 * ne produit jamais de niveau Motifs artificiel.
 */
function buildActionsFullTableHtml(evenement) {
  const actions = getNestedArrayCI(evenement, "Actions");
  if (!actions.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucune action disponible pour cet événement.</p></div>`;
  }
  return actions.map((action) => `<div class="detail-table-wrap"><table class="data-table">${buildActionTableHtml(action)}</table></div>`).join("");
}

/**
 * Tableau niveau 2 (Événements d'un voyage) — TOUS les événements du
 * voyage (voir getEvenementsVoyage : `evenements`, repli `evenements_preparation`).
 * Chaque ligne événement est toujours dépliable (même sans action, auquel
 * cas un message est affiché) afin d'ouvrir son propre tableau Actions,
 * lui-même indépendant de celui des autres événements. Appelé par
 * renderDynamicTable() via detailOptions.buildDetailHtml (voir tables.js)
 * pour le tableau PRINCIPAL "Liste des voyages" (moduleKey "voyage_principale").
 */
function buildEvenementsTableHtml(voyage) {
  const evenements = getEvenementsVoyage(voyage);
  if (!evenements.length) {
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>Aucun événement disponible pour ce voyage.</p></div>`;
  }
  const theadHtml = `<tr>${EVENEMENT_COLUMNS.map((c) => `<th>${c.label}</th>`).join("")}</tr>`;
  const rowsHtml = evenements
    .map((ev) => {
      const cells = EVENEMENT_COLUMNS.map((c, i) => {
        const cls = c.cls ? ` class="${c.cls}"` : "";
        const icon = i === 0 ? `<span class="row-expand-icon" aria-hidden="true"></span>` : "";
        return `<td${cls}>${icon}${formatNestedCellValue(ev?.[c.key], c.type)}</td>`;
      }).join("");
      const actionsHtml = buildActionsFullTableHtml(ev);
      return (
        `<tr class="row-clickable">${cells}</tr>` +
        `<tr class="row-detail"><td colspan="${EVENEMENT_COLUMNS.length}">${actionsHtml}</td></tr>`
      );
    })
    .join("");
  return `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody>${rowsHtml}</tbody></table></div>`;
}

/** Branche le Master/Detail (clic → dépli/repli) sur TOUS les sous-tableaux
 * Événements/Actions imbriqués générés par buildEvenementsTableHtml, une
 * fois le tbody du tableau PRINCIPAL rempli. Chaque niveau (Événements,
 * Actions) a son propre <tbody> (voir bindMasterDetailToggle dans
 * tables.js) : les expansions restent strictement indépendantes entre
 * voyages, entre événements d'un même voyage, et entre actions d'un même
 * événement — jamais mélangées. */
function bindVoyageNestedToggles(tbody) {
  tbody.querySelectorAll(":scope > tr.row-detail table.data-table > tbody").forEach((nestedTbody) => {
    bindMasterDetailToggle(nestedTbody);
  });
}

function renderVoyageApp() {
  const voy = getAllVoyages();
  // Dataset unique du module : la liste éligible de la période (mêmes règles
  // que le tableau). Source commune du KPI "Nombre de voyages", de son
  // drill-down et de la liste paginée — KPI et liste ne peuvent plus diverger.
  const dataset = sortDossiersRecents(filterValidRows(voy, "voyages_periode"), "voyages_periode");
  // Chauffeurs / véhicules distincts dérivés du MÊME dataset que la liste :
  // le nombre de lignes uniques de chaque vue détaillée = valeur du KPI.
  const chauffStats = computeVoyageChauffeurStats(dataset);
  const vehStats = computeVoyageVehiculeStats(dataset);

  // Montant Voyages — règle unique partagée avec le Dashboard (voir
  // computeMontantVoyagesMetier dans metrics.js) : somme des montants de
  // tous les voyages de la période, excepté les voyages statut ANNULEE.
  const montantVoyages = computeMontantVoyagesMetier(voy);

  fillKpiGrid("kpi-voyage", [
    {
      label: "Montant Voyages",
      value: formatMoney(montantVoyages),
      icon: "bi-cash-coin",
      variant: "success", drilldown: registerKpiDrilldown("voyages-eligibles", "Voyages concernés", getVoyagesMontantEligibles(voy), "voyage_principale")
    },
    { label: "Nombre de voyages", value: formatNumber(dataset.length), icon: "bi-signpost-2", variant: "warning", drilldown: registerKpiDrilldown("voyages-tous", "Liste des voyages", dataset, "voyage_principale") },
    { label: "Chauffeurs mobilisés", value: formatNumber(chauffStats.length), icon: "bi-person-badge", variant: "primary", drilldown: registerKpiDrilldown("voyage-chauffeurs-mobilises", "Chauffeurs mobilisés", chauffStats, "voyage_chauffeurs", VOYAGE_CHAUFFEUR_COLUMNS, null, true) },
    { label: "Véhicules mobilisés", value: formatNumber(vehStats.length), icon: "bi-truck", variant: "info", drilldown: registerKpiDrilldown("voyage-vehicules-mobilises", "Véhicules mobilisés", vehStats, "voyage_vehicules", VOYAGE_VEHICULE_COLUMNS, null, true) }
  ]);

  // 3 KPI des charges — même ensemble de voyages que la liste (getAllVoyages,
  // déjà filtré par période). Logique métier unique dans apps.js (voir
  // sumMontantChargesFinancieres / sumVolumeCarburantVoyages /
  // sumChargesAFacturerVoyages). Drill-down : modale KPI avec colonnes
  // 100% dynamiques (moduleKey "voyage_charges"), même jeu de lignes que
  // les valeurs affichées.
  fillKpiGrid("kpi-voyage-charges", [
    { label: "Charges financières", value: formatMoney(sumMontantChargesFinancieres(voy)), icon: "bi-cash-stack", variant: "danger", drilldown: registerKpiDrilldown("voyage-charges-financieres", "Charges financières", getActionsChargesParCode(voy, ["ETAFMCHF", "ETAFMACHF", "DECARG"]), "voyage_charges") },
    { label: "Charge en volume de carburant", value: `${formatNumber(sumVolumeCarburantVoyages(voy), 0)} L`, icon: "bi-fuel-pump", variant: "warning", drilldown: registerKpiDrilldown("voyage-volume-carburant", "Carburant servi pour les voyages", getCarburantExecuteVoyages(voy), "voyage_charges") },
    { label: "Charges à facturer", value: formatMoney(sumChargesAFacturerVoyages(voy)), icon: "bi-receipt", variant: "success", drilldown: registerKpiDrilldown("voyage-charges-a-facturer", "Charges à facturer aux clients", getMotifsFacturablesVoyages(voy), "voyage_charges") }
  ]);

  const donut = countByStatut(voy);
  createDoughnutChart(
    "chart-voyage-app",
    donut.labels.length ? donut.labels : ["Aucune donnée"],
    donut.values.length ? donut.values : [1]
  );

  // Liste des voyages : paginée (100 lignes par page), compteur = TOTAL du
  // dataset, recherche sur le jeu complet, export CSV/PDF sur tout le jeu
  // filtré — jamais seulement la page courante.
  initPaginatedDynamicTable({
    theadId: "thead-voyage",
    tbodyId: "tbody-voyage",
    searchInputId: "search-voyage",
    countId: "search-voyage-count",
    paginationId: "pagination-voyage",
    rows: dataset,
    moduleKey: "voyage_principale",
    pageSize: 100,
    csvBtnId: "btn-voyage-csv",
    pdfBtnId: "btn-voyage-pdf",
    title: "Voyages",
    // Navigation hiérarchique Voyage → Événements → Actions → Motifs (voir
    // buildEvenementsTableHtml ci-dessus). Le tableau PRINCIPAL lui-même
    // (colonnes, filtres, recherche, tri, pagination, export, boutons)
    // reste strictement inchangé : seul le contenu déplié change.
    detailOptions: {
      buildDetailHtml: buildEvenementsTableHtml,
      drawerTitle: "Événements",
      afterRender: bindVoyageNestedToggles
    }
  });
}

/* ───────── Commande ───────── */

function renderCommande() {
  const cmd = Store.data.commandes || [];
  const all = cmd;
  // Même Montant Commandes que la carte Finance du dashboard — pas de
  // nouveau calcul, réutilisation directe de computeFinances().
  const fin = computeFinances();
  // Carte principale — commandes prises en compte par le montant global
  // (tous les statuts sauf REJETE / ANNUELLE, voir getCommandesEligiblesMontant).
  const commandesMontant = getCommandesEligiblesMontant(all);
  // KPI Validées / Dispatchées — statut strictement VALIDE / DISPATCHEE.
  const validees = all.filter(isCommandeValideeOuDispatchee);
  const dispatchees = all.filter(isCommandeDispatchee);
  // KPI — Commandes annulées (statut réel FormSolution).
  const annulees = countCommandesAnnulees(all);

  fillKpiGrid("kpi-commande", [
    { label: "Commandes", value: formatMoney(fin.caPrevisionnel), detail: `${formatNumber(commandesMontant.length)} commande${commandesMontant.length > 1 ? "s" : ""}`, icon: "bi-bag-check", variant: "purple", drilldown: registerKpiDrilldown("commande-concernees", "Commandes concernées", commandesMontant, "commande") },
    { label: "Validées", value: formatMoney(sumMontant(validees)), detail: `${formatNumber(validees.length)} commande${validees.length > 1 ? "s" : ""}`, icon: "bi-check2-circle", variant: "success", drilldown: registerKpiDrilldown("commande-validees", "Commandes validées", validees, "commande") },
    { label: "Dispatchées", value: formatMoney(sumMontant(dispatchees)), detail: `${formatNumber(dispatchees.length)} commande${dispatchees.length > 1 ? "s" : ""}`, icon: "bi-send", variant: "info", drilldown: registerKpiDrilldown("commande-dispatchees", "Commandes dispatchées", dispatchees, "commande") },
    { label: "Commandes annulées", value: formatNumber(annulees), icon: "bi-x-circle", variant: "danger", drilldown: registerKpiDrilldown("commandes-annulees", "Commandes annulées", all.filter(isCommandeAnnulee), "commande") }
  ]);

  const series = seriesCaParJour(all, 14);
  createLineChart(
    "chart-commande",
    series.labels.length ? series.labels : ["—"],
    [
      lineDataset(
        "Montant / jour",
        series.values.length ? series.values : [0],
        CHART_COLORS.purple,
        true
      )
    ]
  );

  initPaginatedDynamicTable({
    theadId: "thead-commande",
    tbodyId: "tbody-commande",
    searchInputId: "search-commande",
    countId: "search-commande-count",
    paginationId: "pagination-commande",
    rows: sortDossiersRecents(filterValidRows(all, "commandes"), "commandes"),
    // Tableau PRINCIPAL uniquement : ordre de colonnes dédié + fusion
    // Code client / Client (voir commande_principale dans tables.js).
    // L'Explorateur et les modales KPI conservent le moduleKey "commande".
    moduleKey: "commande_principale",
    pageSize: 100,
    csvBtnId: "btn-commande-csv",
    pdfBtnId: "btn-commande-pdf",
    title: "Commandes"
  });
}

/* ───────── Administration ───────── */

/**
 * « Tous les champs de la vue » pour les tableaux à colonnes fixes (Employés,
 * Parc de véhicules) : les colonnes prioritaires d'abord (`baseColumns`, lignes
 * construites par `toBaseRow`), puis CHAQUE autre champ simple présent dans les
 * fiches Administration, avec son libellé humanisé et sa valeur formatée
 * (dates JJ/MM/AAAA, montants…). `consumedKeys` : champs source déjà repris
 * sous un autre nom (ex. prenoms → Prénom). Les champs techniques restent cachés.
 * @returns {{rows: object[], columns: {key: string, label: string, type?: string}[]}}
 */
function withAllSourceFields(sourceRows, toBaseRow, baseColumns, consumedKeys) {
  const used = new Set(baseColumns.map((c) => c.key.toLowerCase()).concat(consumedKeys.map((k) => k.toLowerCase())));
  const extraKeys = [];
  (sourceRows || []).forEach((src) =>
    Object.keys(src || {}).forEach((k) => {
      const lk = k.toLowerCase();
      if (used.has(lk) || k.startsWith("_") || DYNAMIC_COLUMNS_EXCLUDED.has(lk)) return;
      used.add(lk);
      extraKeys.push(k);
    })
  );
  const keys = filterOutListColumns(extraKeys, sourceRows);
  const fixedType = (k) => {
    const t = inferDynamicCellType(k);
    return t === "ref" || t === "badge" ? t : t === "date" ? "mono" : t === "money" ? "money" : undefined;
  };
  const columns = baseColumns.concat(keys.map((k) => ({ key: `src:${k}`, label: humanizeFieldKey(k), type: fixedType(k) })));
  const rows = (sourceRows || []).map((src) => {
    const row = toBaseRow(src);
    keys.forEach((k) => {
      row[`src:${k}`] = formatDynamicCellValue(src[k], inferDynamicCellType(k), k, null);
    });
    return row;
  });
  return { rows, columns };
}

function renderAdministration() {
  const stats = computeAdminStats();
  fillKpiGrid("kpi-admin", [
    { label: "Effectif", value: formatNumber(stats.effectif), icon: "bi-people", variant: "neutral" },
    { label: "Fonctions distinctes", value: formatNumber(stats.fonctionsDistinctes), icon: "bi-briefcase", variant: "primary" },
    {
      label: "Âge moyen",
      value: stats.ageMoyen === null ? "—" : `${stats.ageMoyen.toFixed(1)} ans`,
      icon: "bi-calendar3",
      variant: "info",
      missing: stats.ageMoyen === null
      // TODO si date_naissance absente sur les fiches
    },
    { label: "Chauffeurs", value: formatNumber(stats.chauffeurs), icon: "bi-person-badge", variant: "warning" }
  ]);

  const fLabels = Object.keys(stats.fonctions);
  const fValues = fLabels.map((k) => stats.fonctions[k]);
  createDoughnutChart(
    "chart-admin-fonctions",
    fLabels.length ? fLabels : ["Aucune donnée"],
    fValues.length ? fValues : [1]
  );

  createBarChart(
    "chart-admin-ages",
    Object.keys(stats.ageBins),
    [barDataset("Effectif", Object.values(stats.ageBins), CHART_COLORS.info)],
    { plugins: { legend: { display: false } } }
  );

  createBarChart(
    "chart-admin-anciennete",
    Object.keys(stats.ancBins),
    [barDataset("Effectif", Object.values(stats.ancBins), CHART_COLORS.primary)],
    { plugins: { legend: { display: false } } }
  );

  const employes = withAllSourceFields(
    Store.employes,
    (e) => ({
      matricule: e.matricule || "—",
      nom: e.nom || "—",
      prenom: e.prenoms || "—",
      fonction: e.fonction || "—",
      telephone: e.telephone || "—",
      lieu: e.lieu_service || "—"
    }),
    [
      { key: "matricule", label: "Matricule", type: "ref" },
      { key: "nom", label: "Nom" },
      { key: "prenom", label: "Prénom" },
      { key: "fonction", label: "Fonction" },
      { key: "telephone", label: "Téléphone", type: "mono" },
      { key: "lieu", label: "Lieu" }
    ],
    ["prenoms", "lieu_service"]
  );
  initPaginatedDynamicTable({
    tbodyId: "tbody-employes",
    searchInputId: "search-employes",
    countId: "search-employes-count",
    paginationId: "pagination-employes",
    rows: employes.rows,
    columns: employes.columns,
    pageSize: 100,
    csvBtnId: "btn-employes-csv",
    pdfBtnId: "btn-employes-pdf",
    title: "Employés"
  });

  const vehicules = withAllSourceFields(
    Store.vehicules,
    (v) => ({
      immatriculation: v.immatriculation || "—",
      categorie: v.categorie || "—",
      identifiant: v.identifiant || "—",
      chassis: v.chassis_tr || "—",
      marque: v.marque || "—",
      modele: v.modele || "—",
      // Colonne statut de jtrucks_vehicules (vide = disponible), cf. isRessourceEnMission.
      statut: isRessourceEnMission(v) ? "En mission" : v.statut || "Disponible"
    }),
    [
      { key: "immatriculation", label: "Immatriculation", type: "ref" },
      { key: "categorie", label: "Catégorie" },
      { key: "identifiant", label: "Identifiant", type: "ref" },
      { key: "chassis", label: "Châssis", type: "mono" },
      { key: "marque", label: "Marque" },
      { key: "modele", label: "Modèle" },
      { key: "statut", label: "Statut", type: "badge" }
    ],
    ["chassis_tr"]
  );
  initPaginatedDynamicTable({
    tbodyId: "tbody-vehicules-parc",
    searchInputId: "search-vehicules-parc",
    countId: "search-vehicules-parc-count",
    paginationId: "pagination-vehicules-parc",
    rows: vehicules.rows,
    columns: vehicules.columns,
    pageSize: 100,
    csvBtnId: "btn-vehicules-parc-csv",
    pdfBtnId: "btn-vehicules-parc-pdf",
    title: "Parc de véhicules"
  });
}

/* ───────── Rapport & Ravitaillements (dossier.Rapport) ───────── */

const RAPPORT_COLUMNS = [
  { key: "date", label: "Date", type: "mono" },
  { key: "consommation_index", label: "Consommation index", type: "num" },
  { key: "ecart_pompiste", label: "Écart pompiste", type: "num" },
  { key: "ecart_theorique", label: "Écart théorique", type: "num" },
  { key: "stock_theorique", label: "Stock théorique", type: "num" },
  { key: "stock_ouverture", label: "Stock ouverture", type: "num" },
  { key: "quantite_consommee", label: "Quantité consommée", type: "num" },
  { key: "quantite_consommee_vanne", label: "Quantité consommée vanne", type: "num" },
  { key: "jauge_cm", label: "Jauge (cm)", type: "num" },
  { key: "quantite_l", label: "Quantité (L)", type: "num" },
  { key: "stock_fermeture", label: "Stock fermeture", type: "num" }
];

const RAVITAILLEMENTS_COLUMNS = [
  { key: "date", label: "Date", type: "mono" },
  { key: "cuve20m3", label: "Cuve 20M3", type: "num" },
  { key: "cuve30m3", label: "Cuve 30M3", type: "num" },
  { key: "quantite", label: "Quantité", type: "num" },
  { key: "autres", label: "Autres", type: "num" }
];

function formatRapportCell(v) {
  if (v === undefined || v === null || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  const hasDecimal = String(v).replace(",", ".").includes(".");
  return formatNumber(n, hasDecimal ? 1 : 0);
}

function buildRapportRows(carburationData) {
  const rows = [];
  (carburationData || []).forEach((dossier) => {
    const r = dossier.Rapport;
    if (!r || typeof r !== "object") return;
    const t = r.Total;
    if (!t || typeof t !== "object") return;
    rows.push({
      date: formatDate(r.date) || "—",
      consommation_index: formatRapportCell(t.consommation_index),
      ecart_pompiste: formatRapportCell(t.ecart_pompiste),
      ecart_theorique: formatRapportCell(t.ecart_theorique),
      stock_theorique: formatRapportCell(t.stock_theorique),
      stock_ouverture: formatRapportCell(t.stock_ouverture),
      quantite_consommee: formatRapportCell(t.quantite_consommee),
      quantite_consommee_vanne: formatRapportCell(t.quantite_consommee_vanne),
      jauge_cm: formatRapportCell(t.jauge_cm),
      quantite_l: formatRapportCell(t.quantite_l),
      stock_fermeture: formatRapportCell(t.stock_fermeture)
    });
  });
  return rows;
}

/**
 * Lecture défensive d'un champ du bloc Reception (tableau RAVITAILLEMENTS) :
 * clé cherchée d'abord au niveau du bloc (insensible à la casse via
 * getFieldCI), puis en profondeur (findValueByKeyDeep), avec déballage d'un
 * éventuel wrapper objet FormSolution ({quantite}/{value}/{text}…). Retourne
 * undefined si introuvable — formatRapportCell() affichera alors "—".
 * Lecture seule : aucune donnée source n'est modifiée ; chaque valeur reste
 * liée à SA clé, garantissant son positionnement sous le bon en-tête.
 */
function readReceptionField(recv, key) {
  let v = getFieldCI(recv, key);
  if (v === undefined && typeof findValueByKeyDeep === "function") {
    v = findValueByKeyDeep(recv, String(key).toLowerCase());
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    v = v.quantite ?? v.value ?? v.text ?? v.valeur ?? extractObjectText(v);
  }
  return v;
}

function buildRavitaillementsRows(carburationData) {
  const rows = [];
  (carburationData || []).forEach((dossier) => {
    const r = getFieldCI(dossier, "Rapport");
    if (!r || typeof r !== "object") return;
    const recv = getFieldCI(r, "Reception");
    if (!recv || typeof recv !== "object") return;
    rows.push({
      date: formatDate(r.date) || "—",
      cuve20m3: formatRapportCell(readReceptionField(recv, "cuve20m3")),
      cuve30m3: formatRapportCell(readReceptionField(recv, "cuve30m3")),
      quantite: formatRapportCell(readReceptionField(recv, "quantite")),
      autres: formatRapportCell(readReceptionField(recv, "autres"))
    });
  });
  return rows;
}

/* ───────── Carburation (via voyages_periode.carburant) ───────── */

/**
 * Prix du litre saisi par l'utilisateur pour le KPI "Coût estimé"
 * (aucun prix unitaire n'est exposé par FormSolution). Persisté en
 * localStorage pour survivre à un rafraîchissement de page.
 */
const CarburationState = {
  prixLitre: parseAmount(localStorage.getItem("jtm-prix-litre") || "") || null
};

function renderCarburation() {
  const c = computeCarbuStats();
  const coutEstime = computeCoutEstimeCarburant(CarburationState.prixLitre, c.total);

  // Quantité restante dans les cuves — lecture directe de la liste des
  // cuves FormSolution (getStockCarburant(), aucun recalcul à partir des
  // consommations). Utilisée uniquement par le détail
  // "kpi-carburation-cuves" ci-dessous (Cuve 20 m³ / Cuve 30 m³ / Stock
  // total) — le KPI principal "Volume Consommé" n'affiche plus le stock.
  const stock = getStockCarburant();

  fillKpiGrid("kpi-carburation", [
    {
      // Litres servis (pompe + route) de la période, par date d'exécution :
      // même valeur que la carte résumé du Tableau de bord (computeCarbuStats()).
      label: "Volume Consommé",
      value: formatLitres(c.total) ?? "—",
      icon: "bi-fuel-pump",
      variant: "warning",
      missing: c.total === null || c.total === undefined,
      hint: c.ordonne ? `Ordonné : ${formatLitres(c.ordonne)}` : "",
      // Détail : ordres servis dans la période (mêmes lignes que la vue
      // « Ordres » du rapport de consommation).
      drilldown: registerKpiDrilldown(
        "carbu-consommations",
        "Ordres servis sur la période",
        c.rows.map((row) => formatRapportConsoRow(row, RAPPORT_CONSO_ORDRES_COLUMNS)),
        "rapport_conso",
        RAPPORT_CONSO_ORDRES_COLUMNS
      )
    },
    { label: "Nombre de voyages", value: formatNumber(c.voyagesCarbures), icon: "bi-signpost-2", variant: "primary", drilldown: "carbu-consommations" },
    {
      label: "Coût estimé",
      value: coutEstime === null ? "—" : formatMoney(coutEstime),
      icon: "bi-currency-exchange",
      variant: "danger",
      missing: coutEstime === null
    }
  ]);

  // Quantité restante de carburant dans les cuves (Cuve 20 m³ / Cuve 30 m³).
  fillKpiGrid("kpi-carburation-cuves", [
    {
      label: "Quantité restante Cuve 20 m³",
      value: stock.cuve20 === null ? "—" : formatLitres(stock.cuve20),
      icon: "bi-droplet-half",
      variant: "info",
      missing: stock.cuve20 === null
    },
    {
      label: "Quantité restante Cuve 30 m³",
      value: stock.cuve30 === null ? "—" : formatLitres(stock.cuve30),
      icon: "bi-droplet-half",
      variant: "info",
      missing: stock.cuve30 === null
    },
    {
      label: "Stock total (Cuve20 + Cuve30)",
      value: stock.total === null ? "—" : formatLitres(stock.total),
      icon: "bi-fuel-pump-fill",
      variant: "success",
      missing: stock.total === null,
      hint: stock.capacite20 !== null || stock.capacite30 !== null
        ? `Capacité : ${formatLitres((stock.capacite20 || 0) + (stock.capacite30 || 0))}`
        : ""
    }
  ]);

  const priceInput = document.getElementById("carbu-prix-litre");
  if (priceInput && document.activeElement !== priceInput) {
    priceInput.value = CarburationState.prixLitre || "";
  }

  createBarChart(
    "chart-carbu-top",
    c.topLabels.length ? c.topLabels : ["—"],
    [barDataset("Litres", c.topValues.length ? c.topValues : [0], CHART_COLORS.warning)],
    { plugins: { legend: { display: false } } }
  );

  const note = document.getElementById("carbu-note");
  if (note) {
    note.textContent =
      c.consoMoyenne === null
        ? "Consommation moyenne : —"
        : `Consommation moyenne : ${c.consoMoyenne.toFixed(1)} L / voyage`;
  }

  const evo = seriesCountParJour(
    getAllVoyages().filter((r) => parseAmount(r.carburant) > 0),
    ["lastUpdate", "date_depart_effectif"],
    14
  );
  /* Série litres / jour */
  const litMap = {};
  getAllVoyages().forEach((r) => {
    const d = dateKey(r.lastUpdate || r.date_depart_effectif || "");
    if (d) litMap[d] = (litMap[d] || 0) + parseAmount(r.carburant);
  });
  const litKeys = Object.keys(litMap).sort().slice(-14);
  createLineChart(
    "chart-carbu-evo",
    litKeys.length ? litKeys.map((d) => d.substring(5).replace("-", "/")) : ["—"],
    [
      lineDataset(
        "Litres / jour",
        litKeys.length ? litKeys.map((d) => litMap[d]) : [0],
        CHART_COLORS.danger,
        true
      )
    ]
  );
  void evo;

  // TABLEAUX DES 6 APPLICATIONS — la liste "Ravitaillements" affiche
  // désormais les dossiers bruts de l'application Carburation elle-même
  // (Store.data.carburation, toutes colonnes), comme dans dashboardv22.html
  // (allData['carburation']) — et non plus les voyages recalculés utilisés
  // pour les KPI ci-dessus (c.rows), qui restent inchangés.
  //
  // Colonne "Statut" — on garantit ici la présence d'un champ `statut` à la
  // racine de chaque ligne (valeur réelle FormSolution : EXECUTEE,
  // APPROUVEE, ORDONNEE…), quelle que soit la profondeur à laquelle
  // FormSolution l'expose réellement (racine ou dossier.carburation.statut
  // — mêmes conventions que isDossierCarburationExecutee() dans
  // metrics.js). Les colonnes techniques "Cuves"/"Pompes" sont quant à
  // elles exclues uniquement pour ce tableau via collectDynamicColumns()
  // (tables.js), sans impact sur les 5 autres tableaux applicatifs.
  const ravitaillementRows = sortDossiersRecents(
    filterValidRows(Store.data.carburation || [], "carburation"),
    "carburation"
  ).map((row) => ({
    ...row,
    statut: (row && row.statut) ?? getNestedValue(row, "carburation.statut") ?? row.statut
  }));

  initPaginatedDynamicTable({
    theadId: "thead-carburation",
    tbodyId: "tbody-carburation",
    searchInputId: "search-carburation",
    countId: "search-carburation-count",
    paginationId: "pagination-carburation",
    rows: ravitaillementRows,
    moduleKey: "carburation",
    forcedColumns: getRavitaillementDisplayColumns(Store.data.carburation || []),
    pageSize: 100,
    csvBtnId: "btn-carburation-csv",
    pdfBtnId: "btn-carburation-pdf",
    title: "Carburation"
  });

  // ── Rapport de carburation ──
  const rapportRows = buildRapportRows(Store.data.carburation || []);
  initPaginatedDynamicTable({
    theadId: "thead-rapport",
    tbodyId: "tbody-rapport",
    searchInputId: "search-rapport",
    countId: "search-rapport-count",
    paginationId: "pagination-rapport",
    rows: rapportRows,
    columns: RAPPORT_COLUMNS,
    pageSize: 100,
    csvBtnId: "btn-rapport-csv",
    pdfBtnId: "btn-rapport-pdf",
    title: "Rapport de carburation"
  });

  // ── Ravitaillements ──
  const ravitaillementsRows = buildRavitaillementsRows(Store.data.carburation || []);
  initPaginatedDynamicTable({
    theadId: "thead-ravitaillements",
    tbodyId: "tbody-ravitaillements",
    searchInputId: "search-ravitaillements",
    countId: "search-ravitaillements-count",
    paginationId: "pagination-ravitaillements",
    rows: ravitaillementsRows,
    columns: RAVITAILLEMENTS_COLUMNS,
    pageSize: 100,
    csvBtnId: "btn-ravitaillements-csv",
    pdfBtnId: "btn-ravitaillements-pdf",
    title: "Ravitaillements"
  });
}
