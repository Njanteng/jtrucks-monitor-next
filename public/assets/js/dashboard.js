/**
 * JTrucks Monitor — Rendu Tableau de bord (données Store FormSolution)
 * Dom IDs inchangés vs prompt 1.
 */

function initDashboard() {
  initAppChips();
  initIncidentFilters();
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
  renderAlertsFromStore();
  renderActivityFromStore();
  renderIncidentsFromStore("all");
  renderVoyagesTableFromStore();
  // Carte : aucune position GPS dans les vues → overlay vide
  if (typeof renderFleetMarkers === "function") renderFleetMarkers();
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

  const cards = [
    {
      tab: "commande",
      icon: "bi-bag-check",
      variant: "commande",
      title: "Commandes",
      metrics: [
        ["Montant commandes", formatMoney(fin.caPrevisionnel) ?? "—"],
        ["Commandes totales", formatNumber(allCmd.length) ?? "—"],
        ["Commandes validées", `${formatMoney(validSum) ?? "—"} / ${formatNumber(validCount) ?? "—"}`]
      ]
    },
    {
      tab: "voyage",
      icon: "bi-signpost-2",
      variant: "voyage",
      title: "Voyages",
      metrics: [
        ["Montant Voyages", formatMoney(montantVoyages) ?? "—"],
        ["Voyages", formatNumber(voy.length) ?? "—"],
        ["Chauffeurs / Véhicules mobilisés", `${formatNumber(chauffMobilises)} / ${formatNumber(vehMobilises)}`]
      ]
    },
    {
      tab: "caisse",
      icon: "bi-safe",
      variant: "caisse",
      title: "Caisse",
      metrics: [
        ["Encaissements", formatMoney(encaissements) ?? "—"],
        ["Décaissements", formatMoney(decaissements) ?? "—"],
        ["Opérations", formatNumber(countCaisseOperationsExecutees(caisse)) ?? "—"]
      ]
    },
    {
      tab: "carburation",
      icon: "bi-fuel-pump",
      variant: "carburation",
      title: "Carburation",
      metrics: [
        ["Volume Consommé", formatLitres(carbu.total) ?? "—"],
        ["Nombre de voyages carburés", formatNumber(carbu.voyagesCarbures) ?? "—"]
      ]
    },
    {
      tab: "guerite",
      icon: "bi-door-open",
      variant: "guerite",
      title: "Guérite",
      metrics: [
        ["Sorties", gue.sorties === null ? "—" : formatNumber(gue.sorties)],
        ["Entrées", gue.entrees === null ? "—" : formatNumber(gue.entrees)]
      ]
    },
    {
      tab: "facturation",
      icon: "bi-receipt",
      variant: "facturation",
      title: "Facturation",
      metrics: [
        ["Factures établies", formatMoney(montantTtcFacture) ?? "—"],
        ["Factures émises", formatNumber(facturesEmises) ?? "—"],
        ["Factures payées", formatNumber(facturesPayees) ?? "—"]
      ]
    }
  ];

  el.innerHTML = cards
    .map(
      (c) => `
    <div class="app-summary-card fade-in-up" data-tab="${c.tab}" role="button" tabindex="0" aria-label="Ouvrir la section ${c.title}">
      <div class="app-summary-card__header">
        <div class="app-summary-card__icon ${c.variant}"><i class="bi ${c.icon}"></i></div>
        <div class="app-summary-card__title">${c.title}</div>
        <i class="bi bi-chevron-right app-summary-card__chevron"></i>
      </div>
      <div class="app-summary-card__metrics">
        ${c.metrics
          .map(
            ([label, value]) => `
        <div class="app-summary-card__metric">
          <span class="app-summary-card__metric-label">${label}</span>
          <span class="app-summary-card__metric-value font-mono">${value}</span>
        </div>`
          )
          .join("")}
      </div>
    </div>`
    )
    .join("");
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

function renderAlertsFromStore() {
  const list = document.getElementById("alert-list");
  if (!list) return;
  const alerts = buildAlerts();
  if (!alerts.length) {
    // TODO : pas de vue "alertes/incidents" FormSolution dédiée
    list.innerHTML = `<div class="empty-state"><i class="bi bi-bell"></i><p>Aucune alerte dérivée pour la période</p></div>`;
    return;
  }
  list.innerHTML = alerts
    .map(
      (a) => `
    <div class="alert-item">
      <div class="alert-item__icon ${a.severity}"><i class="bi ${a.icon}"></i></div>
      <div>
        <div class="alert-item__title">${a.title}</div>
        <div class="alert-item__meta">${a.meta}</div>
      </div>
    </div>`
    )
    .join("");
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

/**
 * Point 5 — Section Incidents.
 * La section (et son code) est conservée telle quelle, mais reste
 * volontairement vide : les incidents seront développés plus tard.
 * `filter` est conservé en paramètre pour ne pas casser les appels
 * existants (filtres de la section), mais n'a plus d'effet.
 */
function renderIncidentsFromStore(filter) {
  void filter;
  const wrap = document.getElementById("incident-list");
  if (!wrap) return;
  wrap.innerHTML = `<div class="empty-state"><i class="bi bi-shield-check"></i><p>Aucun incident</p></div>`;
}

function computeIncidents() {
  return buildAlerts(12).map((a) => {
    const niveau =
      a.severity === "danger" ? "critique" :
      a.severity === "warning" ? "modere" : "info";
    const parts = String(a.meta || "").split("·").map((x) => x.trim());
    return {
      niveau,
      titre: a.title || "Incident",
      description: a.meta || "—",
      heure: parts[1] || "—",
      vehicule: parts[0] || "—",
      chauffeur: "—"
    };
  });
}

function initIncidentFilters() {
  document.querySelectorAll(".incident-filters button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".incident-filters button")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderIncidentsFromStore(btn.dataset.filter);
    });
  });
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
