/**
 * JTrucks Monitor — Export CSV des listes applicatives
 * (Commandes, Voyages, Caisse, Carburation, Facturation, Guérite)
 *
 * Principe identique à l'export PDF (export-pdf.js) : le CSV exporte
 * UNIQUEMENT ce qui est actuellement affiché dans le tableau — colonnes
 * visibles, valeurs déjà formatées (même format que l'écran, ex. montants
 * avec séparateur des milliers), et lignes filtrées par la recherche en
 * cours (bindTableSearch masque les lignes via style.display = "none" ;
 * ces lignes ne sont jamais exportées).
 * Aucune donnée n'est recalculée : on lit directement le DOM déjà rendu
 * par renderTable() / renderDynamicTable(). Réutilise getVisiblePdfRows()
 * et getPdfTableHeaders() déjà définies dans export-pdf.js.
 */

/** Échappe une valeur pour une cellule CSV (séparateur ";"). */
function csvEscapeCell(value) {
  const s = String(value ?? "");
  if (/[;"\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Génère et télécharge un CSV à partir d'en-têtes/lignes déjà prêts
 * (valeurs déjà formatées comme à l'écran). Factorisée hors de
 * exportTableCsv() ci-dessous pour être réutilisée telle quelle par les
 * nouvelles sections Statistiques (Direction Générale), dont les tableaux
 * sont triés/paginés côté JS : l'export y porte sur l'intégralité des
 * lignes filtrées par la recherche (toutes les pages), jamais uniquement
 * la page actuellement affichée à l'écran — alors que les tableaux
 * applicatifs existants (Commandes, Voyages…) n'ayant pas de pagination,
 * lire le DOM visible (exportTableCsv) y suffit.
 */
/**
 * Nombre affiché « 1 250 129 » (ou « 12 500 FCFA », « 12,5 % ») -> valeur brute exploitable
 * par Excel (« 1250129 », « 12500 », « 12,5 ») : sans séparateur de milliers ni unité.
 * Tout ce qui n'est pas un nombre formaté (références, dates, textes, téléphones) reste intact.
 */
function csvRawNumber(value) {
  const text = String(value ?? "").trim();
  if (!text || !isNumericData(text)) return value;
  const m = text.match(/^([+-]?)([\d\u202f\u00a0 ]+?)([.,]\d+)?\s*(?:FCFA|L|kg|km|m³|%)?$/);
  return m ? `${m[1]}${m[2].replace(/[\u202f\u00a0 ]/g, "")}${m[3] || ""}` : value;
}

function csvSlug(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * @param {{noPeriod?: boolean}} [options] noPeriod : n'ajoute pas la période au nom du fichier
 *   (ex. alertes, qui reflètent surtout l'état actuel).
 */
function downloadCsvRows(headers, rows, title, options = {}) {
  if (!rows || !rows.length) {
    notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }

  const lines = [headers.map(csvEscapeCell).join(";")].concat(
    rows.map((r) => r.map((cell) => csvEscapeCell(csvRawNumber(cell))).join(";"))
  );

  // BOM UTF-8 pour un affichage correct des accents (Excel).
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;"
  });

  saveBlobAs(blob, exportFileName(title, "csv", options));
}

/**
 * Nom des fichiers exportés (CSV, Excel, Word) : titre _ période affichée _ date du jour,
 * ex. `commandes_hier_2026-10-27.xlsx` (la vue exportée se reconnaît au nom).
 * @param {{noPeriod?: boolean}} [options] noPeriod : sans la période (ex. alertes)
 */
function exportFileName(title, ext, options = {}) {
  const periodLabel = !options.noPeriod && typeof getPeriodLabel === "function" ? getPeriodLabel() : "";
  return [csvSlug(title), csvSlug(periodLabel), new Date().toISOString().slice(0, 10)].filter(Boolean).join("_") + "." + ext;
}

/**
 * Génère et télécharge le CSV d'une liste : mêmes colonnes/valeurs/tri/
 * filtre/recherche que le tableau actuellement affiché.
 */
function exportTableCsv(tbodyId, title, searchInputId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  const table = tbody.closest("table");
  if (!table) return;

  const headers = getPdfTableHeaders(table);
  const rows = getVisiblePdfRows(tbody).map((tr) =>
    getPdfExportCells(table, tr).map((td) => td.textContent.trim())
  );

  void searchInputId; // déjà pris en compte via getVisiblePdfRows (lignes masquées exclues)

  if (!rows.length) {
    notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }
  // Choix des champs à exporter (cases à cocher), comme pour le PDF.
  openCsvFieldsModal(headers, rows, title, tbodyId);
}

function initCsvExportButtons() {
  document.querySelectorAll(".btn-export-csv[data-csv-table]").forEach((btn) => {
    if (btn.dataset.csvBound) return;
    btn.dataset.csvBound = "1";
    btn.addEventListener("click", () => {
      exportTableCsv(btn.dataset.csvTable, btn.dataset.csvTitle || "Export", btn.dataset.csvSearch);
    });
  });
}

// Mêmes précautions de chargement que initPdfExportButtons() (export-pdf.js) :
// boutons statiques dans le panel__header, jamais recréés par innerHTML.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCsvExportButtons);
} else {
  initCsvExportButtons();
}
