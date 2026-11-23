/**
 * JTrucks Monitor — Menu « Exporter » : un seul bouton par tableau, quatre formats
 * (CSV, Excel, PDF, Word).
 *
 * Les anciens boutons « Exporter en CSV » / « Exporter en PDF » restent dans la
 * page, masqués : ils portent toute la logique d'export de leur tableau
 * (recherche, filtres, tri, toutes les pages…). Le menu les déclenche :
 *  - CSV  → bouton CSV ;          Excel → bouton CSV en demandant le format xlsx ;
 *  - PDF  → bouton PDF ;          Word  → bouton PDF en demandant le format docx.
 * La fenêtre de choix des champs lit le format demandé (ExportFormat.take) :
 * Excel = mêmes champs que le CSV (sans limite), Word = mêmes règles que le
 * PDF. Aucun gestionnaire d'export existant n'est dupliqué.
 */
const ExportFormat = (() => {
  let requested = null;
  return {
    /** Lance `trigger` (clic synchrone sur un bouton d'export) en demandant `format`. */
    request(format, trigger) {
      requested = format;
      try {
        trigger();
      } finally {
        requested = null;
      }
    },
    /** Format demandé pendant le clic en cours, sinon `fallback` (« csv » ou « pdf »). */
    take(fallback) {
      const f = requested;
      requested = null;
      return f || fallback;
    }
  };
})();

const EXPORT_FORMATS = [
  { format: "csv", icon: "bi-filetype-csv", label: "CSV", hint: "Données brutes" },
  { format: "xlsx", icon: "bi-file-earmark-excel", label: "Excel", hint: ".xlsx" },
  { format: "pdf", icon: "bi-file-earmark-pdf", label: "PDF", hint: "Papier à en-tête" },
  { format: "docx", icon: "bi-file-earmark-word", label: "Word", hint: ".docx modifiable" }
];

/**
 * Referme la liste avant de lancer l'export : le bouton du menu devient ensuite « occupé »
 * (désactivé, ux.js) et Bootstrap ne refermerait plus une liste dont le bouton est désactivé.
 */
function closeExportMenu(menuEl) {
  const toggle = menuEl && menuEl.querySelector(".export-menu__toggle");
  if (toggle && window.bootstrap) window.bootstrap.Dropdown.getOrCreateInstance(toggle).hide();
}

/** Bouton « Exporter ▾ » et sa liste des 4 formats (items [data-export-format]). */
function exportMenuHtml(toggleClass, ariaLabel) {
  const items = EXPORT_FORMATS.map(
    (f) => `<li><button type="button" class="dropdown-item export-menu__item" data-export-format="${f.format}">
        <i class="bi ${f.icon}" aria-hidden="true"></i><span class="export-menu__name">${f.label}</span><span class="export-menu__hint">${f.hint}</span>
      </button></li>`
  ).join("");
  return `<button type="button" class="${toggleClass} export-menu__toggle dropdown-toggle" data-bs-toggle="dropdown"
      data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" aria-label="${ariaLabel}">
      <i class="bi bi-download" aria-hidden="true"></i><span class="export-menu__label">Exporter</span>
    </button>
    <ul class="dropdown-menu dropdown-menu-end export-menu__list">${items}</ul>`;
}

const ExportMenu = (() => {
  const isCsv = (b) => b.matches('[id$="-csv"], .btn-export-csv');
  const isPdf = (b) => b.matches('[id$="-pdf"], .btn-export-pdf');

  /** Remplace chaque paire de boutons CSV + PDF de `root` par un menu « Exporter ». */
  function enhance(root = document) {
    root.querySelectorAll("button").forEach((csv) => {
      if (!isCsv(csv) || csv.closest(".export-menu")) return;
      const pdf = Array.from(csv.parentElement.children).find((b) => b !== csv && b.tagName === "BUTTON" && isPdf(b));
      if (!pdf) return;

      const menu = document.createElement("div");
      menu.className = "dropdown export-menu";
      const title = (csv.closest(".panel, .modal-content")?.querySelector(".panel__title, .modal-title")?.textContent || "").trim();
      const modalStyle = !csv.classList.contains("btn-refresh");
      menu.innerHTML = exportMenuHtml(modalStyle ? "btn btn-primary" : "btn-refresh", title ? `Exporter « ${title} »` : "Exporter");
      csv.parentElement.insertBefore(menu, csv);
      // Les boutons d'origine restent les déclencheurs (masqués, hors du parcours clavier).
      [csv, pdf].forEach((b) => {
        b.hidden = true;
        b.classList.add("export-menu__source");
        menu.appendChild(b);
      });
      menu.addEventListener("click", (e) => {
        const item = e.target.closest("[data-export-format]");
        if (!item) return;
        closeExportMenu(menu);
        const format = item.dataset.exportFormat;
        if (format === "csv") csv.click();
        else if (format === "pdf") pdf.click();
        else ExportFormat.request(format, () => (format === "xlsx" ? csv : pdf).click());
      });
    });
  }

  function init() {
    enhance(document);
  }

  return { enhance, init };
})();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", ExportMenu.init);
} else {
  ExportMenu.init();
}
