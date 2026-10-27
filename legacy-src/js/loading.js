/**
 * États de chargement de l'interface (skeleton, grisé, statut, auto-refresh).
 *
 * - 1er chargement : classe body.is-loading--initial -> skeleton (CSS), déjà
 *   posée dans le HTML serveur pour éviter un écran de zéros avant les scripts
 * - rechargements (période, onglet, Actualiser, auto) : body.is-loading--refresh
 *   -> anciennes données grisées
 * - le statut de la barre latérale (ex-« Système opérationnel ») affiche
 *   Chargement… / Actualisation… / Mis à jour à HH:MM / Données partielles / Échec
 * - pas de rafraîchissement automatique : les données se rechargent au changement de
 *   période et via le bouton « Actualiser » de la barre latérale
 *
 * start()/stop() sont appelés par refreshAll() (api/formsolution.js).
 */
const LoadingUI = (() => {
  let initialized = false;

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
    const failed = Store.error ? [] : Store.failedViews || [];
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
    cl.add("is-loading");
    cl.toggle("is-loading--initial", initial);
    cl.toggle("is-loading--refresh", !initial);
    document.querySelector(".main-zone")?.setAttribute("aria-busy", "true");
    renderStatus("loading");
    if (initial) announce("Chargement des données…");
  }

  function stop() {
    document.body.classList.remove("is-loading", "is-loading--initial", "is-loading--refresh");
    document.querySelector(".main-zone")?.setAttribute("aria-busy", "false");
    const partial = !Store.error && (Store.failedViews || []).length > 0;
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
