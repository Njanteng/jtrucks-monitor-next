/**
 * JTrucks Monitor — Page "À propos" (documentation intégrée)
 *
 * Contenu 100% statique (aucune dépendance à Store/FormSolution) : rendu
 * une seule fois au chargement de l'app dans #about-content (voir
 * index.html, onglet "tab-about"). Le texte affiché est volontairement
 * isolé dans les constantes ci-dessous pour rester facile à maintenir
 * sans toucher au HTML ni à la logique de rendu.
 */

/** 2.1 / 2.3 / 2.5 / 4 — listes à puces avec icône (Bootstrap Icons). */
const ABOUT_DASHBOARD_FEATURES = [
  { icon: "bi-graph-up-arrow", text: "CA prévisionnel avec tendance vs période précédente." },
  { icon: "bi-bar-chart-steps", text: "Barres de disponibilité." },
  { icon: "bi-grid-1x2", text: "Cartes KPI interactives." },
  { icon: "bi-bell", text: "Alertes automatiques." },
  { icon: "bi-clock-history", text: "Activité récente." },
  { icon: "bi-geo-alt", text: "Carte de flotte." }
];

const ABOUT_STATISTIQUES = [
  { icon: "bi-people", text: "Top clients" },
  { icon: "bi-person-badge", text: "Top chauffeurs" },
  { icon: "bi-truck", text: "Top véhicules" }
];

const ABOUT_CONFORT = [
  { icon: "bi-funnel", text: "Filtre global" },
  { icon: "bi-moon-stars", text: "Mode sombre" },
  { icon: "bi-search", text: "Recherche" },
  { icon: "bi-layout-sidebar", text: "Sidebar" },
  { icon: "bi-bell", text: "Notifications" },
  { icon: "bi-plug", text: "Connexion FormSolution" }
];

const ABOUT_BON_A_SAVOIR = [
  { icon: "bi-geo-alt", title: "Carte GPS", text: "Localisation de la flotte." },
  { icon: "bi-fuel-pump", title: "Coût carburant", text: "Estimé à partir du prix au litre renseigné." },
  { icon: "bi-bell", title: "Notifications", text: "Alertes issues des modules supervisés." }
];

/** 2.2 — Tableau "Modules" (mêmes icônes que les cartes applicatives du dashboard). */
const ABOUT_MODULES = [
  { icon: "bi-bag-check", variant: "commande", module: "Commande", kpis: "CA prévisionnel, nombre de commandes, commandes dispatchées, commandes annulées" },
  { icon: "bi-signpost-2", variant: "voyage", module: "Voyage", kpis: "Montant voyages, voyages, chauffeurs, véhicules" },
  { icon: "bi-safe", variant: "caisse", module: "Caisse", kpis: "Encaissements, décaissements, opérations" },
  { icon: "bi-door-open", variant: "guerite", module: "Guérite", kpis: "Mouvements, entrées, sorties" },
  { icon: "bi-receipt", variant: "facturation", module: "Facturation", kpis: "Factures établies, validées, payées" },
  { icon: "bi-fuel-pump", variant: "carburation", module: "Carburation", kpis: "Volume consommé, voyages carburés, coût estimé" },
  { icon: "bi-person-badge", variant: "admin", module: "Administration", kpis: "Effectif, fonctions, chauffeurs" }
];

/** 3 — "Comment l'utiliser" : chaque étape n'a, pour l'instant, qu'un titre. */
const ABOUT_STEPS = [
  { icon: "bi-box-arrow-in-right", title: "Se connecter" },
  { icon: "bi-compass", title: "Se repérer dans l'interface" },
  { icon: "bi-calendar3", title: "Filtrer par période" },
  { icon: "bi-folder2-open", title: "Explorer un module" },
  { icon: "bi-download", title: "Exporter" },
  { icon: "bi-sliders", title: "Personnaliser" },
  { icon: "bi-arrow-clockwise", title: "Rafraîchir" }
];

const ABOUT_STEP_PLACEHOLDER = "(description complète)";

function aboutIconList(items) {
  return `
    <ul class="about-icon-list">
      ${items
        .map(
          (it) => `
        <li class="about-icon-list__item">
          <span class="about-icon-list__icon"><i class="bi ${it.icon}"></i></span>
          <span class="about-icon-list__text">${it.text}</span>
        </li>`
        )
        .join("")}
    </ul>`;
}

function aboutModulesTable() {
  return `
    <div class="data-table-wrap">
      <table class="data-table about-table">
        <thead>
          <tr><th>Module</th><th>KPI clés</th></tr>
        </thead>
        <tbody>
          ${ABOUT_MODULES.map(
            (m) => `
          <tr>
            <td>
              <span class="about-module-cell">
                <span class="page-header__icon ${m.variant} about-module-cell__icon"><i class="bi ${m.icon}"></i></span>
                ${m.module}
              </span>
            </td>
            <td>${m.kpis}</td>
          </tr>`
          ).join("")}
        </tbody>
      </table>
    </div>`;
}

function aboutSteps() {
  return `
    <ol class="about-steps">
      ${ABOUT_STEPS.map(
        (s, i) => `
      <li class="about-steps__item">
        <span class="about-steps__index">${i + 1}</span>
        <span class="about-steps__icon"><i class="bi ${s.icon}"></i></span>
        <span class="about-steps__body">
          <span class="about-steps__title">${s.title}</span>
          <span class="about-steps__desc">${ABOUT_STEP_PLACEHOLDER}</span>
        </span>
      </li>`
      ).join("")}
    </ol>`;
}

function aboutBonASavoir() {
  return `
    <div class="about-cards-grid">
      ${ABOUT_BON_A_SAVOIR.map(
        (b) => `
      <div class="about-mini-card">
        <span class="about-mini-card__icon"><i class="bi ${b.icon}"></i></span>
        <div>
          <div class="about-mini-card__title">${b.title}</div>
          <div class="about-mini-card__text">${b.text}</div>
        </div>
      </div>`
      ).join("")}
    </div>`;
}

function buildAboutHtml() {
  return `
    <div class="about-page">
      <div class="about-hero">
        <div class="about-hero__icon"><i class="bi bi-truck"></i></div>
        <div>
          <h1 class="about-hero__title">JTrucks Monitor — Release Notes</h1>
          <p class="about-hero__subtitle">Dashboard de supervision — Groupe Magnong</p>
        </div>
        <button type="button" class="btn-refresh about-back-btn" id="btn-about-back">
          <i class="bi bi-arrow-left"></i> Retour au tableau de bord
        </button>
      </div>

      <div class="panel about-card">
        <div class="panel__header"><div class="panel__title"><i class="bi bi-info-circle"></i> 1. Présentation</div></div>
        <div class="panel__body">
          <p class="about-text">
            JTrucks Monitor est le tableau de bord de pilotage qui consolide, en lecture seule, les données
            produites par les modules JTrucks (Commande, Voyage, Caisse, Guérite, Facturation, Carburation,
            Administration). Il permet à la Direction, aux responsables logistiques et à toute personne ayant
            des droits de supervision de suivre en un coup d'œil l'activité qui lui concerne uniquement.
          </p>
          <div class="about-callout">
            <span class="about-callout__icon"><i class="bi bi-exclamation-circle"></i></span>
            <span><strong>NB :</strong> si nous n'avons pas des accès de supervision sur un module ou une
            démarche, alors nous ne verrons que du vide ou des valeurs nulles.</span>
          </div>
        </div>
      </div>

      <div class="panel about-card">
        <div class="panel__header"><div class="panel__title"><i class="bi bi-stack"></i> 2. Fonctionnalités</div></div>
        <div class="panel__body">
          <h3 class="about-subtitle">2.1 Tableau de bord général</h3>
          ${aboutIconList(ABOUT_DASHBOARD_FEATURES)}

          <hr class="about-divider" />

          <h3 class="about-subtitle">2.2 Modules</h3>
          ${aboutModulesTable()}

          <hr class="about-divider" />

          <h3 class="about-subtitle">2.3 Statistiques</h3>
          ${aboutIconList(ABOUT_STATISTIQUES)}

          <hr class="about-divider" />

          <h3 class="about-subtitle">2.4 Rapports</h3>
          <p class="about-text">Explication complète des exports CSV et PDF.</p>

          <hr class="about-divider" />

          <h3 class="about-subtitle">2.5 Confort d'utilisation</h3>
          ${aboutIconList(ABOUT_CONFORT)}
        </div>
      </div>

      <div class="panel about-card">
        <div class="panel__header"><div class="panel__title"><i class="bi bi-lightbulb"></i> 3. Comment l'utiliser</div></div>
        <div class="panel__body">
          ${aboutSteps()}
        </div>
      </div>

      <div class="panel about-card">
        <div class="panel__header"><div class="panel__title"><i class="bi bi-patch-check"></i> 4. Bon à savoir</div></div>
        <div class="panel__body">
          ${aboutBonASavoir()}
        </div>
      </div>

      <div class="about-footer">JTrucks Monitor — © 2026</div>
    </div>`;
}

let aboutRendered = false;

function initAbout() {
  const container = document.getElementById("about-content");
  if (!container || aboutRendered) return;
  container.innerHTML = buildAboutHtml();
  applyZebraStriping(container.querySelector(".about-table tbody"));
  aboutRendered = true;

  document.getElementById("btn-about-back")?.addEventListener("click", () => {
    if (typeof switchTab === "function") switchTab("dashboard");
  });
}
