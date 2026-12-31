/**
 * États de chargement de l'interface (skeleton, grisé, statut, blocs sans données).
 *
 * - 1er chargement : classe body.is-loading--initial -> skeleton, déjà posée
 *   dans le HTML serveur pour éviter un écran de zéros avant les scripts.
 *   Les formes des graphiques et des valeurs fixes sont en CSS (components.css) ;
 *   cartes, lignes de tableau, fil d'activité et listes « fantômes » sont posés
 *   par Skeleton.mount() dans les conteneurs que le rendu remplit ensuite
 *   (innerHTML) : le rendu les remplace sans rien savoir du skeleton.
 * - fin du 1er chargement : fantômes restants retirés, données en fondu court
 *   (body.is-revealing).
 * - rechargements (période, onglet, Actualiser) : body.is-loading--refresh
 *   -> anciennes données grisées
 * - le statut de la barre latérale (ex-« Système opérationnel ») affiche
 *   Chargement… / Actualisation… / Mis à jour à HH:MM / Données partielles / Échec
 * - blocs dont un module est en échec (attribut data-source) : « Données
 *   indisponibles » ou « Données incomplètes », recalculé à chaque rendu.
 * - pas de rafraîchissement automatique : les données se rechargent au changement de
 *   période et via le bouton « Actualiser » de la barre latérale
 *
 * start()/stop() sont appelés par refreshAll() (api/formsolution.js).
 */

/** Nœuds « fantômes » du skeleton (marqués data-skel-node). */
const Skeleton = (() => {
  // Largeurs « pseudo-aléatoires » mais stables d'un chargement à l'autre.
  const WIDTHS = [68, 46, 82, 57, 38, 74, 52, 88, 42, 63];
  const width = (i) => WIDTHS[i % WIDTHS.length];
  const NODE = 'data-skel-node aria-hidden="true"';
  const bar = (w) => `<span class="skel skel-text" style="width:${typeof w === "number" ? `${w}%` : w}"></span>`;
  const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");

  /** Carte KPI ; variantes : detail (montant + effectif), hint (ligne d'aide), exploit (Exploitation). */
  function kpiCard(i, variant) {
    if (variant === "exploit") {
      return `<div class="kpi-card kpi-card--exploit skel-card" ${NODE}>
        <div class="exploit-resource__head"><div class="kpi-card__icon skel"></div><div class="exploit-resource__head-main">${bar("7rem")}</div></div>
        <div class="exploit-resource__value"><span class="exploit-resource__count">${bar("4.5rem")}</span></div>
        <div class="exploit-resource__label">${bar("5rem")}</div>
        <div class="progress-slim exploit-resource__bar skel"></div>
        <div class="exploit-resource__meta">${bar("6rem")}</div>
        <div class="kpi-card__separator"></div>
        <ul class="exploit-resource__lines">${times([3, 5, 2][i % 3], (l) => `
          <li class="exploit-detail__line"><span class="exploit-detail__label">${bar(`${5 + ((i + l) % 3)}rem`)}</span><span class="exploit-detail__value">${bar("3rem")}</span></li>`)}
        </ul>
      </div>`;
    }
    return `<div class="kpi-card skel-card${variant === "detail" ? " kpi-card--facturation" : ""}" ${NODE}>
      <div class="kpi-card__icon skel"></div>
      <div class="kpi-card__body">
        <div class="kpi-card__value">${bar(45 + (width(i) % 40))}</div>
        ${variant === "detail" ? `<div class="kpi-card__detail">${bar(34)}</div><div class="kpi-card__separator"></div>` : ""}
        <div class="kpi-card__label">${bar(width(i + 3))}</div>
        ${variant === "hint" ? `<div class="kpi-card__hint">${bar(40)}</div>` : ""}
      </div>
    </div>`;
  }

  function kpiGrid(grid) {
    const n = Number(grid.dataset.skelCount) || 4;
    grid.classList.toggle("kpi-grid--3", n === 3); // comme fillKpiGrid() (apps.js)
    grid.innerHTML = times(n, (i) => kpiCard(i, grid.dataset.skelVariant));
  }

  /** Lignes fantômes alignées sur les colonnes de l'en-tête (en-tête fantôme s'il est construit au rendu). */
  function table(tbody) {
    const tbl = tbody.closest("table");
    const head = tbl.tHead && tbl.tHead.rows[0];
    if (head && !head.cells.length) {
      head.innerHTML = times(6, (c) => `<th ${NODE}>${bar(35 + (width(c + 4) % 45))}</th>`);
    }
    const cols = head ? Array.from(head.cells) : [];
    if (!cols.length) return;
    // Tableaux à défilement : assez de lignes pour remplir leur hauteur maximale (450 px).
    const rows = tbl.closest(".data-table-wrap--scroll") ? 10 : 5;
    tbody.innerHTML = times(rows, (r) => `<tr class="skel-row" ${NODE} inert>${cols
      .map((th, c) => {
        if (th.classList.contains("cell-num")) return `<td class="cell-num">${bar("3.5rem")}</td>`;
        if (!th.hasAttribute("data-skel-node") && !th.textContent.trim()) return "<td></td>"; // colonne d'actions
        return `<td>${bar(width(r * 3 + c * 7))}</td>`;
      })
      .join("")}</tr>`);
  }

  function timeline(el) {
    // 6 entrées ≈ la hauteur maximale du fil (320 px), presque toujours atteinte.
    el.innerHTML = times(6, (i) => `<div class="timeline__item" ${NODE}>
      <span class="timeline__dot skel"></span>
      <div class="timeline__time">${bar("2.6rem")}</div>
      <div class="timeline__text">${bar(width(i + 2))}</div>
    </div>`);
  }

  function list(el) {
    // 8 entrées ≈ la hauteur maximale des listes Top / Flop (220 px).
    el.innerHTML = times(8, (i) => `<li class="stat-subblock__item" ${NODE}>${bar(width(i + 5))}${bar("4.5rem")}</li>`);
  }

  function mount() {
    const root = document.getElementById("main-content");
    if (!root) return;
    root.querySelectorAll(".kpi-grid[data-skel-count]").forEach(kpiGrid);
    const summary = document.getElementById("app-summary-grid");
    if (summary && typeof appSummarySkeletonHtml === "function") summary.innerHTML = appSummarySkeletonHtml();
    root.querySelectorAll("table.data-table > tbody[id]").forEach(table);
    root.querySelectorAll(".timeline[id]").forEach(timeline);
    root.querySelectorAll(".stat-subblock__list[id]").forEach(list);
  }

  /** Fantômes encore en place (conteneur non re-rendu, chargement en échec). */
  function unmount() {
    document.querySelectorAll("[data-skel-node]").forEach((n) => n.remove());
  }

  return { mount, unmount };
})();

/**
 * Modules dont l'échec n'est signalé que sur leur propre page (blocs « Données
 * indisponibles »), ni dans le bandeau ni dans le statut de la barre latérale :
 * Facturation = factures du Monitor (/api/factures), dont le panneau affiche
 * déjà sa propre erreur ; un utilisateur sans droits de facturation n'est pas
 * alerté partout.
 */
const QUIET_FAILURES = ["Facturation"];

/** Modules en échec au dernier chargement à signaler partout (bandeau, statut). */
function reportedFailures() {
  const failed = Store.error ? [] : Store.failedViews || [];
  return failed.filter((m) => !QUIET_FAILURES.includes(m));
}

/**
 * Blocs dont TOUS les modules ont échoué au dernier chargement (Store.failedViews).
 * data-source = libellés des modules dont dépend le bloc (cf. MODULE_LABELS) :
 * contenu remplacé par « Données indisponibles » + Réessayer. Un échec partiel
 * n'affiche rien : le bloc montre ce qui a été chargé.
 */
const BlockStates = (() => {
  function noteHtml(missing) {
    return `<div class="block-state">
      <i class="bi bi-cloud-slash" aria-hidden="true"></i>
      <strong>Données indisponibles</strong>
      <span>FormSolution n'a pas renvoyé les données ${missing.length > 1 ? "des modules" : "du module"} ${missing.join(", ")}.</span>
      <button type="button" class="btn-refresh" data-block-retry><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Réessayer</button>
    </div>`;
  }

  // La note est posée hors des zones que le rendu remplace (innerHTML).
  function place(block, html) {
    if (block.classList.contains("kpi-grid")) return block.insertAdjacentHTML("beforebegin", html);
    if (block.classList.contains("panel")) {
      const body = block.querySelector(":scope > .panel__body");
      return (body || block).insertAdjacentHTML("afterbegin", html);
    }
    const header = block.querySelector(":scope > .big-card__header");
    if (header) return header.insertAdjacentHTML("afterend", html);
    block.insertAdjacentHTML("afterbegin", html);
  }

  function apply() {
    document.querySelectorAll(".block-state").forEach((n) => n.remove());
    document.querySelectorAll(".is-unavailable").forEach((n) => n.classList.remove("is-unavailable"));
    const failed = Store.error ? [] : Store.failedViews || [];
    if (!failed.length) return;

    document.querySelectorAll("[data-source]").forEach((block) => {
      const sources = block.dataset.source.split(/\s+/).filter(Boolean);
      if (!sources.length || !sources.every((s) => failed.includes(s))) return;
      block.classList.add("is-unavailable");
      place(block, noteHtml(sources));
    });
  }

  function init() {
    // Après TOUS les rendus déclenchés par jtrucks:data-ready (chargement,
    // période restaurée du cache, changement de thème) : les notes suivent
    // toujours les données affichées.
    document.addEventListener("jtrucks:data-ready", () => setTimeout(apply, 0));
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-block-retry]");
      if (!btn) return;
      btn.disabled = true;
      refreshAll({ force: true }).catch(() => {});
    });
  }

  return { apply, init };
})();

const LoadingUI = (() => {
  let initialized = false;
  let revealTimer = null;

  const clock = (d) =>
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

  function setStatus(state, text) {
    const box = document.querySelector(".sidebar__status");
    const label = box && box.querySelector(".sidebar__status-text");
    if (!box || !label) return;
    box.classList.remove("sidebar__status--loading", "sidebar__status--warning", "sidebar__status--error");
    if (state !== "ok") box.classList.add(`sidebar__status--${state}`);
    label.textContent = text;
    box.title = text;
  }

  function renderStatus(state) {
    const at = Store.lastRefresh ? clock(Store.lastRefresh) : "";
    if (state === "loading") setStatus("loading", Store.lastRefresh ? "Actualisation…" : "Chargement…");
    else if (state === "error") setStatus("error", at ? `Échec · données de ${at}` : "Échec du chargement");
    else if (state === "partial") setStatus("warning", `Données partielles · ${at}`);
    else setStatus("ok", `Mis à jour à ${at || clock(new Date())}`);
  }

  /** Bandeau « certaines sections n'ont pas pu être chargées » + Réessayer. */
  function renderBanner() {
    const banner = document.getElementById("partial-banner");
    if (!banner) return;
    const failed = reportedFailures();
    banner.hidden = failed.length === 0;
    const text = banner.querySelector("[data-banner-text]");
    if (text && failed.length) {
      text.textContent = `Certaines données n'ont pas pu être chargées : ${failed.join(", ")}.`;
    }
  }

  function announce(message) {
    const live = document.getElementById("load-status");
    if (live) live.textContent = message;
  }

  function start() {
    const initial = !Store.lastRefresh;
    const cl = document.body.classList;
    clearTimeout(revealTimer);
    cl.remove("is-revealing");
    cl.add("is-loading");
    cl.toggle("is-loading--initial", initial);
    cl.toggle("is-loading--refresh", !initial);
    // Aucune donnée encore affichée : les conteneurs ne contiennent au plus
    // qu'un état vide d'initialisation, remplacé par les fantômes.
    if (initial) Skeleton.mount();
    document.querySelector(".main-zone")?.setAttribute("aria-busy", "true");
    renderStatus("loading");
    if (initial) announce("Chargement des données…");
  }

  function stop() {
    const cl = document.body.classList;
    const wasInitial = cl.contains("is-loading--initial");
    if (wasInitial) Skeleton.unmount();
    cl.remove("is-loading", "is-loading--initial", "is-loading--refresh");
    if (wasInitial && !Store.error) {
      cl.add("is-revealing");
      revealTimer = setTimeout(() => cl.remove("is-revealing"), 600);
    }
    document.querySelector(".main-zone")?.setAttribute("aria-busy", "false");
    document.querySelectorAll("[data-block-retry]").forEach((b) => { b.disabled = false; });
    const partial = reportedFailures().length > 0;
    renderStatus(Store.error ? "error" : partial ? "partial" : "ok");
    renderBanner();
    announce(Store.error ? "Échec du chargement des données." : "");
  }

  function init() {
    if (initialized) return; // une seule initialisation
    initialized = true;
    if (!document.getElementById("load-bar")) {
      const bar = document.createElement("div");
      bar.id = "load-bar";
      bar.setAttribute("aria-hidden", "true");
      document.body.appendChild(bar);
    }
    if (!document.getElementById("load-status")) {
      const live = document.createElement("div");
      live.id = "load-status";
      live.className = "visually-hidden";
      live.setAttribute("role", "status");
      live.setAttribute("aria-live", "polite");
      document.body.appendChild(live);
    }
    BlockStates.init();
    // Erreur de chargement : notification avec « Réessayer » (session expirée = redirection, pas de toast).
    document.addEventListener("jtrucks:data-error", (e) => {
      const msg = (e.detail && e.detail.message) || "erreur inconnue";
      if (/session expirée/i.test(msg)) return;
      notify(`Impossible de charger les données. ${msg}`, "error", {
        duration: 12000,
        action: { label: "Réessayer", onClick: () => refreshAll({ force: true }).catch(() => {}) }
      });
    });
  }

  return { start, stop, init };
})();

function initLoadingUI() {
  LoadingUI.init();
}
