/**
 * Petits comportements transverses :
 *  - délai de frappe sur les champs de recherche/filtre des tableaux
 *  - bouton « occupé » (spinner) pendant la génération d'un PDF
 *  - accessibilité : lien d'évitement, touche Échap
 */
(function () {
  // ---------- 1. Délai de frappe (200 ms) ----------
  // Écouteur en phase de capture : l'évènement d'origine est retenu puis
  // ré-émis une seule fois quand l'utilisateur marque une pause.
  const DEBOUNCE_MS = 200;
  const FILTER_INPUTS = 'input[type="search"], thead input[type="text"], thead input:not([type]), .list-search input';
  const timers = new WeakMap();
  document.addEventListener(
    "input",
    (e) => {
      const el = e.target;
      if (e._debounced || !(el instanceof HTMLInputElement) || !el.matches(FILTER_INPUTS)) return;
      e.stopImmediatePropagation();
      clearTimeout(timers.get(el));
      timers.set(el, setTimeout(() => {
        const again = new Event("input", { bubbles: true });
        again._debounced = true;
        el.dispatchEvent(again);
      }, DEBOUNCE_MS));
    },
    true
  );

  // ---------- 2. Bouton occupé pendant la génération d'un fichier (PDF, Word, Excel) ----------
  let lastButton = null;
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    // Choix d'un format dans un menu « Exporter » : c'est le bouton du menu qui devient occupé.
    const menu = btn && btn.closest(".export-menu");
    lastButton = menu && btn.matches(".export-menu__item") ? menu.querySelector(".export-menu__toggle") : btn;
  }, true);

  function setBusy(btn, on) {
    if (!btn) return;
    btn.classList.toggle("is-busy", on);
    btn.disabled = on;
    btn.setAttribute("aria-busy", on ? "true" : "false");
  }
  [
    "generateAndDownloadPdf", "generateFacturationPdf", "exportFichePdf",
    "generateAndDownloadDocx", "generateFacturationDocx", "exportFicheDocx",
    "downloadXlsxRows", "exportFicheXlsx"
  ].forEach((name) => {
    const original = globalThis[name];
    if (typeof original !== "function") return;
    globalThis[name] = async function (...args) {
      const btn = lastButton;
      setBusy(btn, true);
      try {
        return await original.apply(this, args);
      } finally {
        setBusy(btn, false);
      }
    };
  });

  // ---------- 3. Accessibilité ----------
  document.addEventListener("click", (e) => {
    const skip = e.target.closest(".skip-link");
    if (!skip) return;
    e.preventDefault(); // évite de modifier le hash (réservé à l'état de la vue)
    const main = document.getElementById("main-content");
    if (main) { main.focus(); main.scrollIntoView(); }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (typeof closeNotifPanel === "function") closeNotifPanel();
    document.getElementById("settings-panel")?.setAttribute("hidden", "");
    const dd = document.getElementById("period-dropdown");
    if (dd && dd.classList.contains("open")) {
      dd.classList.remove("open");
      const btn = document.getElementById("period-btn");
      btn?.classList.remove("open");
      btn?.focus();
    }
  });
})();
