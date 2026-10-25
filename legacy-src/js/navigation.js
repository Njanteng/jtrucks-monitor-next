/**
 * JTrucks Monitor — Navigation par onglets, sidebar, période globale
 * Le changement de période déclenche refreshAll() (rechargement API).
 */

const TAB_LABELS = {
  dashboard: "Tableau de bord",
  statistiques: "Statistiques",
  rapports: "Rapports",
  exploitation: "Exploitation",
  facturation: "Facturation",
  guerite: "Guérite",
  caisse: "Caisse",
  voyage: "Voyage",
  commande: "Commande",
  administration: "Administration",
  carburation: "Carburation"
};

const PERIOD_OPTIONS = [
  "Aujourd'hui",
  "Hier",
  "7 derniers jours",
  "30 derniers jours",
  "Cette semaine",
  "Ce mois",
  "Ce trimestre",
  "Ce semestre",
  "Cette année",
  "Personnalisé"
];

let currentTab = "dashboard";
let currentPeriod = "Aujourd'hui";

function initNavigation() {
  if (typeof initPeriodDisplays === "function") initPeriodDisplays();
  document.querySelectorAll(".sidebar .nav-link[data-tab]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      switchTab(link.dataset.tab);
      closeMobileSidebar();
    });
  });

  const appSelect = document.getElementById("app-select");
  if (appSelect) {
    appSelect.addEventListener("change", () => {
      const val = appSelect.value;
      switchTab(val === "toutes" ? "dashboard" : val);
    });
  }

  const toggleBtn = document.getElementById("sidebar-toggle");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      if (window.innerWidth < 992) {
        document.getElementById("sidebar").classList.toggle("open");
        document.getElementById("sidebar-overlay").classList.toggle("visible");
      } else {
        document.getElementById("sidebar").classList.toggle("collapsed");
        document.querySelector(".app-shell").classList.toggle("sidebar-collapsed");
        ViewState.saveSidebar(document.getElementById("sidebar").classList.contains("collapsed"));
      }
    });
  }

  document.getElementById("sidebar-overlay")?.addEventListener("click", closeMobileSidebar);

  initPeriodSelector();

  // CORRECTIF session : .btn-refresh est une classe de STYLE (réutilisée
  // par tous les boutons Export CSV/PDF de l'app), pas un déclencheur. Le
  // sélecteur ciblait auparavant .btn-refresh en général, ce qui liait
  // refreshAll() à ~40 boutons d'export en plus des ~10 vrais boutons
  // "Actualiser" — un simple export CSV/PDF rechargeait donc TOUTES les
  // vues FormSolution (13 requêtes parallèles), expliquant la création
  // massive de sessions constatée. On cible désormais exclusivement
  // [data-action="refresh"], posé uniquement sur les vrais boutons
  // "Actualiser" (voir index.html).
  document.querySelectorAll('[data-action="refresh"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.classList.add("spinning");
      try {
        await refreshAll({ force: true });
      } finally {
        setTimeout(() => btn.classList.remove("spinning"), 400);
      }
    });
  });

  document.getElementById("btn-notifications")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleNotifPanel();
  });

  document.getElementById("btn-user-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleSettingsPanel();
  });

  document.getElementById("btn-logout")?.addEventListener("click", () => {
    logout();
  });

  if (localStorage.getItem("jtm-dark-mode") === "1") {
    document.documentElement.classList.add("dark-mode");
    const icon = document.getElementById("dark-mode-icon");
    const labelDark = document.getElementById("dark-mode-label");
    if (icon) icon.className = "bi bi-sun-fill";
    if (labelDark) labelDark.textContent = "Mode clair";
  }

  document.addEventListener("click", (e) => {
    const notif = document.getElementById("notif-panel");
    const notifBtn = document.getElementById("btn-notifications");
    if (notif && !notif.hidden && !notif.contains(e.target) && notifBtn && !notifBtn.contains(e.target)) {
      notif.hidden = true;
    }

    const settings = document.getElementById("settings-panel");
    const settingsBtn = document.getElementById("btn-user-menu");
    if (settings && !settings.hidden && !settings.contains(e.target) && settingsBtn && !settingsBtn.contains(e.target)) {
      settings.hidden = true;
    }
  });
}

function closeMobileSidebar() {
  document.getElementById("sidebar")?.classList.remove("open");
  document.getElementById("sidebar-overlay")?.classList.remove("visible");
}

function switchTab(tabId, opts = {}) {
  if (!TAB_LABELS[tabId]) return;
  currentTab = tabId;

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    const match = panel.id === `tab-${tabId}`;
    panel.hidden = !match;
    if (match) {
      panel.classList.remove("fade-in-up");
      void panel.offsetWidth;
      panel.classList.add("fade-in-up");
    }
  });

  document.querySelectorAll(".sidebar .nav-link[data-tab]").forEach((link) => {
    const active = link.dataset.tab === tabId;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.title = `${TAB_LABELS[tabId]} · JTrucks Monitor`;

  const crumb = document.getElementById("breadcrumb-current");
  if (crumb) crumb.textContent = TAB_LABELS[tabId];

  const appSelect = document.getElementById("app-select");
  if (appSelect) {
    const appTabs = [
      "facturation",
      "guerite",
      "caisse",
      "voyage",
      "commande",
      "administration",
      "carburation"
    ];
    appSelect.value = appTabs.includes(tabId) ? tabId : "toutes";
  }

  document.querySelectorAll(".period-pill").forEach((el) => {
    el.textContent = currentPeriod;
  });

  if (tabId === "dashboard") refreshFleetMap();

  if (typeof onTabChange === "function") onTabChange(tabId);

  // Onglet dans l'URL (bouton « précédent »). `silent` : restauration, pas d'entrée d'historique.
  if (!opts.silent) ViewState.sync("push");
}

function initPeriodSelector() {
  const btn = document.getElementById("period-btn");
  const dropdown = document.getElementById("period-dropdown");
  const label = document.getElementById("period-label");
  if (!btn || !dropdown) return;

  dropdown.innerHTML =
    PERIOD_OPTIONS.map(
      (opt) =>
        `<button type="button" data-period="${opt}" class="${opt === currentPeriod ? "active" : ""}">${opt}</button>`
    ).join("") +
    `
    <div class="period-custom" id="period-custom">
      <input type="date" class="form-control form-control-sm" id="period-from" />
      <input type="date" class="form-control form-control-sm" id="period-to" />
      <button type="button" class="btn btn-primary btn-sm w-100 mt-1" id="period-apply">Appliquer</button>
    </div>`;

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    dropdown.classList.toggle("open");
    btn.classList.toggle("open");
  });

  dropdown.addEventListener("click", (e) => {
    const target = e.target.closest("[data-period]");
    if (!target) return;

    const period = target.dataset.period;
    dropdown.querySelectorAll("[data-period]").forEach((b) => b.classList.remove("active"));
    target.classList.add("active");

    const customEl = document.getElementById("period-custom");
    if (period === "Personnalisé") {
      customEl?.classList.add("visible");
      return;
    }

    customEl?.classList.remove("visible");
    applyPeriod(period);
    dropdown.classList.remove("open");
    btn.classList.remove("open");
  });

  document.getElementById("period-apply")?.addEventListener("click", () => {
    const from = document.getElementById("period-from")?.value;
    const to = document.getElementById("period-to")?.value;
    const text = from && to ? `${from} → ${to}` : "Personnalisé";
    applyPeriod(text, from, to);
    dropdown.classList.remove("open");
    btn.classList.remove("open");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".period-selector")) {
      dropdown.classList.remove("open");
      btn.classList.remove("open");
    }
  });

  if (label) label.textContent = currentPeriod;
}

function applyPeriod(period, from, to) {
  currentPeriod = period;
  const label = document.getElementById("period-label");
  if (label) label.textContent = period;
  document.querySelectorAll(".period-pill").forEach((el) => {
    el.textContent = period;
  });

  document.querySelectorAll("#period-dropdown [data-period]").forEach((b) => {
    b.classList.toggle("active", b.dataset.period === period);
  });

  setPeriodFromLabel(period, from, to);
  if (typeof updatePeriodDisplays === "function") updatePeriodDisplays();
  ViewState.sync("replace");
  // Période déjà chargée récemment : affichage instantané (cache) ; sinon requêtes.
  // L'erreur éventuelle est signalée par LoadingUI (toast + statut).
  refreshAll().catch((err) => console.error(err));
}

function toggleNotifPanel() {
  const panel = document.getElementById("notif-panel");
  if (!panel) return;
  if (panel.hidden) {
    renderNotifPanel();
    panel.hidden = false;
    document.getElementById("settings-panel")?.setAttribute("hidden", "");
  } else {
    panel.hidden = true;
  }
}

function closeNotifPanel() {
  const panel = document.getElementById("notif-panel");
  if (panel) panel.hidden = true;
}

function renderNotifPanel() {
  const body = document.getElementById("notif-panel-body");
  if (!body) return;
  // Point 5 : la section Incidents reste vide (code conservé, développement ultérieur).
  body.innerHTML = "<p style=\"padding:16px;text-align:center;color:var(--text-muted)\">Aucun incident</p>";
}

function toggleSettingsPanel() {
  const panel = document.getElementById("settings-panel");
  if (!panel) return;
  if (panel.hidden) {
    panel.hidden = false;
    document.getElementById("notif-panel")?.setAttribute("hidden", "");
  } else {
    panel.hidden = true;
  }
}

function toggleDarkMode() {
  const html = document.documentElement;
  const isDark = html.classList.toggle("dark-mode");
  const icon = document.getElementById("dark-mode-icon");
  const label = document.getElementById("dark-mode-label");
  if (icon) icon.className = isDark ? "bi bi-sun-fill" : "bi bi-moon-stars-fill";
  if (label) label.textContent = isDark ? "Mode clair" : "Mode sombre";
  localStorage.setItem("jtm-dark-mode", isDark ? "1" : "0");

  // Modification 2 : les graphiques Chart.js portent leurs couleurs en dur au
  // moment de leur création → on les recrée avec les données déjà en mémoire
  // (pas de nouvel appel réseau) pour qu'ils reprennent la palette du thème.
  if (Store.lastRefresh) {
    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  }
}
