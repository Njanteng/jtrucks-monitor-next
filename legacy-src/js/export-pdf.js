/**
 * JTrucks Monitor — Export PDF des listes applicatives
 * (Commandes, Voyages, Caisse, Carburation, Facturation, Guérite)
 *
 * Principe : le PDF exporte UNIQUEMENT ce qui est actuellement affiché
 * dans le tableau — colonnes visibles, valeurs affichées, et lignes
 * filtrées par la recherche en cours (bindTableSearch masque les lignes
 * via style.display = "none" ; ces lignes ne sont jamais exportées).
 * Aucune donnée n'est recalculée : on lit directement le DOM déjà rendu
 * par renderTable().
 */

/** Lignes réellement visibles d'un tbody (hors lignes masquées par la recherche / état vide).
 * Correctif : ne considère que les <tr> ENFANTS DIRECTS du tbody principal
 * (jamais tbody.querySelectorAll("tr"), qui remonterait aussi les <tr> des
 * sous-tableaux Master/Detail imbriqués — Actions DECARG, Motifs, lignes de
 * facture… — et les ferait apparaître à tort dans les exports CSV/PDF). */
function getVisiblePdfRows(tbody) {
  return Array.from(tbody.children).filter((tr) => {
    if (tr.tagName !== "TR") return false;
    if (tr.style.display === "none") return false;
    if (tr.querySelector(":scope > td > .empty-state")) return false;
    // Lignes de détail Master/Detail (facturelignes, Actions DECARG…) :
    // jamais exportées, ouvertes ou non — les exports CSV/PDF ne portent
    // que sur les lignes du tableau PRINCIPAL (mêmes colonnes qu'à l'écran).
    if (tr.classList.contains("row-detail")) return false;
    return true;
  });
}

/** En-têtes de colonnes tels qu'affichés dans le tableau.
 * Correctif : `table.tHead` ne renvoie que le <thead> propre à CE tableau
 * (jamais celui d'un sous-tableau Master/Detail imbriqué plus loin dans le
 * DOM), contrairement à `table.querySelectorAll("thead th")` qui remontait
 * à tort les en-têtes des sous-tableaux (Actions DECARG, Motifs…). */
function getPdfTableHeaders(table) {
  // Colonnes marquées data-no-export (ex. colonne « Actions » à boutons) : jamais exportées.
  return Array.from(table.tHead ? table.tHead.querySelectorAll("th") : [])
    .filter((th) => !th.hasAttribute("data-no-export"))
    .map((th) => th.textContent.trim());
}

/** Cellules d'une ligne à exporter (mêmes colonnes que getPdfTableHeaders). */
function getPdfExportCells(table, tr) {
  const skip = new Set();
  Array.from(table.tHead ? table.tHead.querySelectorAll("th") : []).forEach((th, i) => {
    if (th.hasAttribute("data-no-export")) skip.add(i);
  });
  return Array.from(tr.querySelectorAll("td")).filter((_, i) => !skip.has(i));
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Fond de page A4 (lettre à en-tête, filigrane Groupe Magnong) — utilisé
 * par TOUS les PDF générés dans l'application. Un template par orientation
 * (fichiers à la racine du projet), chacun chargé une seule fois puis mis
 * en cache en base64 pour ne jamais refaire la requête réseau.
 * ══════════════════════════════════════════════════════════════════
 */
const PDF_PAGE_TEMPLATES = {
  // Marges en pt (A4 = 595×842) : elles laissent respirer le bandeau
  // d'en-tête (logo/coordonnées), le pied de page (mentions légales) et,
  // en paysage, la mention verticale "Powered by" du bord droit.
  portrait: {
    file: "pageWithFiletA4.png",
    format: "PNG",
    margins: { left: 56, right: 56, top: 130, bottom: 90 }
  },
  landscape: {
    file: "pageWithFiletA4Landscape.jpg",
    format: "JPEG",
    margins: { left: 40, right: 48, top: 110, bottom: 80 }
  }
};

const pdfBackgroundDataUrlCache = {};
async function getPdfBackgroundDataUrl(orientation) {
  const { file } = PDF_PAGE_TEMPLATES[orientation];
  if (pdfBackgroundDataUrlCache[file]) return pdfBackgroundDataUrlCache[file];
  const res = await fetch(file);
  const blob = await res.blob();
  pdfBackgroundDataUrlCache[file] = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return pdfBackgroundDataUrlCache[file];
}

/**
 * Pose le template de l'orientation du document sur la page courante et
 * sur chaque page ajoutée ensuite (autoTable compris) ; renvoie ses marges.
 * Le PDF reste généré même si le fond de page est indisponible.
 */
async function applyPdfPageTemplate(doc, orientation) {
  const template = PDF_PAGE_TEMPLATES[orientation];
  let bg = null;
  try {
    bg = await getPdfBackgroundDataUrl(orientation);
  } catch (e) {
    bg = null;
  }
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  // L'image est posée AVANT le contenu de la page, qui est donc toujours
  // dessiné au-dessus.
  const drawBackground = () => {
    // Compression « FAST » : sans elle, jsPDF intègre le PNG portrait
    // décompressé (≈ 26 Mo par PDF au lieu de ≈ 0,2 Mo). L'alias fait
    // réutiliser la même image sur chaque page.
    if (bg) doc.addImage(bg, template.format, 0, 0, pageWidth, pageHeight, `fond-${orientation}`, "FAST");
  };
  drawBackground();
  doc.internal.events.subscribe("addPage", drawBackground);
  return template.margins;
}

/**
 * Génère et télécharge le PDF final, au format A4 portrait, avec le fond
 * de page (pageWithFiletA4.png) reproduit sur CHAQUE page, le contenu
 * (titre, filtres, tableau, pagination) étant toujours dessiné au-dessus.
 * `headers`/`rows` ne contiennent ici QUE les champs choisis par
 * l'utilisateur (voir openPdfFieldsModal), déjà dans l'ordre souhaité.
 */
async function generateAndDownloadPdf(headers, rows, title, filtersLine) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  // 3 à 5 colonnes restent en portrait ; au-delà, le paysage évite de
  // découper les nombres et garde la même charte graphique.
  const orientation = headers.length >= 6 ? "landscape" : "portrait";
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const {
    left: marginLeft,
    right: marginRight,
    top: marginTop,
    bottom: marginBottom
  } = await applyPdfPageTemplate(doc, orientation);

  const now = new Date();
  const dateStr = `${now.toLocaleDateString("fr-FR")} ${now.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;

  doc.setFontSize(14);
  doc.setFont(undefined, "bold");
  doc.setTextColor(30);
  doc.text(cleanPdfCellText(`JTrucks Monitor — ${title}`), marginLeft, marginTop);

  doc.setFontSize(9);
  doc.setFont(undefined, "normal");
  doc.setTextColor(120);
  doc.text(`Généré le ${dateStr}`, marginLeft, marginTop + 16);
  if (filtersLine) doc.text(cleanPdfCellText(filtersLine), marginLeft, marginTop + 30);
  doc.setTextColor(0);

  // Les cellules arrivent déjà formatées en fr-FR (montants avec espaces
  // étroits) depuis les tableaux, les statistiques et les modales KPI.
  doc.autoTable({
    head: [headers.map(cleanPdfCellText)],
    body: rows.map((row) => row.map(cleanPdfCellText)),
    startY: marginTop + 46,
    styles: { ...exportTableStyle(headers.length, orientation), overflow: "linebreak" },
    headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [245, 247, 250] },
    // `top` est indispensable ici : sans lui, autoTable retombe sur sa
    // marge haute par défaut (beaucoup plus petite) pour chaque nouvelle
    // page créée par la pagination automatique, ce qui plaçait le contenu
    // trop haut et le faisait chevaucher le bandeau d'en-tête du fond
    // pageWithFiletA4.png à partir de la page 2. En fixant `top: marginTop`
    // (identique à la position utilisée pour la page 1), chaque nouvelle
    // page démarre exactement au même niveau vertical, avec les mêmes
    // marges et le même format A4, tout en conservant le fond de page posé
    // par drawBackground() sur l'événement "addPage".
    margin: { left: marginLeft, right: marginRight, top: marginTop, bottom: marginBottom }
  });

  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Page ${i} / ${totalPages}`, pageWidth - marginRight - 50, pageHeight - marginBottom + 30);
  }

  const filename = `${title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")}_${now.toISOString().slice(0, 10)}.pdf`;
  doc.save(filename);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Sélection des champs avant export PDF (max 5, ordre libre) — commune à
 * TOUS les boutons "Exporter en PDF" de l'application (Commandes, Voyages,
 * Caisse, Carburation, Facturation, Rapport…). Voir modale #modal-pdf-fields
 * dans index.html.
 * ══════════════════════════════════════════════════════════════════
 */
/**
 * Formats de la fenêtre de choix des champs : au moins 1 champ, sans maximum,
 * pour les quatre formats. En PDF / Word, la police du tableau se réduit
 * avec le nombre de colonnes (exportTableStyle) pour que tout tienne en largeur.
 */
const EXPORT_FIELD_FORMATS = {
  csv: { name: "CSV", min: 1, max: Infinity, confirm: "Exporter en CSV" },
  xlsx: { name: "Excel", min: 1, max: Infinity, confirm: "Exporter en Excel" },
  pdf: { name: "PDF", min: 1, max: Infinity, confirm: "Générer le PDF" },
  docx: { name: "Word", min: 1, max: Infinity, confirm: "Générer le document Word" }
};

/**
 * Taille du texte (pt) et marge des cellules d'un tableau PDF / Word selon son
 * nombre de colonnes : inchangé jusqu'à 8 colonnes, puis de plus en plus petit
 * (6 pt au minimum) pour que toutes les colonnes tiennent sur la largeur A4.
 */
function exportTableStyle(columnCount, orientation) {
  const base = orientation === "landscape" ? 8 : 9;
  if (columnCount <= 8) return { fontSize: base, cellPadding: 5 };
  if (columnCount <= 12) return { fontSize: 7, cellPadding: 4 };
  if (columnCount <= 18) return { fontSize: 6.5, cellPadding: 3 };
  return { fontSize: 6, cellPadding: 2 };
}

const PdfFieldsState = {
  format: "pdf", // clé de EXPORT_FIELD_FORMATS
  min: 3,
  max: 8,
  tableKey: "",
  headers: [],
  rows: [],
  title: "",
  filtersLine: "",
  scope: null, // { pageRows?: Array, noPeriod?: boolean } — lignes de la page affichée / options d'export
  selected: []
};

function renderPdfFieldsModalLists() {
  const avail = document.getElementById("pdf-fields-available");
  const selectedList = document.getElementById("pdf-fields-selected");
  const confirmBtn = document.getElementById("btn-pdf-fields-confirm");
  if (!avail || !selectedList) return;

  avail.innerHTML = PdfFieldsState.headers
    .map((h, i) => {
      const checked = PdfFieldsState.selected.includes(i);
      const maxReached = !checked && PdfFieldsState.selected.length >= PdfFieldsState.max;
      return `<label class="pdf-field-check${maxReached ? " pdf-field-check--disabled" : ""}">
        <input type="checkbox" data-field-index="${i}" ${checked ? "checked" : ""} ${maxReached ? "disabled" : ""} />
        <span>${h}</span>
      </label>`;
    })
    .join("");

  selectedList.innerHTML = PdfFieldsState.selected.length
    ? PdfFieldsState.selected
        .map(
          (i, pos) => `<li class="pdf-field-selected-item">
            <span class="pdf-field-selected-order">${pos + 1}</span>
            <span class="pdf-field-selected-name">${PdfFieldsState.headers[i]}</span>
            <span class="pdf-field-selected-actions">
              <button type="button" class="pdf-field-move" data-move="up" data-field-index="${i}" ${pos === 0 ? "disabled" : ""} title="Monter"><i class="bi bi-arrow-up"></i></button>
              <button type="button" class="pdf-field-move" data-move="down" data-field-index="${i}" ${pos === PdfFieldsState.selected.length - 1 ? "disabled" : ""} title="Descendre"><i class="bi bi-arrow-down"></i></button>
              <button type="button" class="pdf-field-remove" data-field-index="${i}" title="Retirer"><i class="bi bi-x-lg"></i></button>
            </span>
          </li>`
        )
        .join("")
    : `<li class="pdf-field-selected-empty">Aucun champ sélectionné</li>`;

  if (confirmBtn) confirmBtn.disabled = PdfFieldsState.selected.length < PdfFieldsState.min;
}

/**
 * Choix « Toutes les lignes (N) » / « Page affichée (n) » : proposé seulement si la vue
 * est paginée (la page affichée contient moins de lignes que le total filtré).
 */
function applyFieldsScope() {
  const box = document.getElementById("pdf-fields-scope");
  if (!box) return;
  const page = PdfFieldsState.scope && PdfFieldsState.scope.pageRows;
  const show = !!page && page.length > 0 && page.length < PdfFieldsState.rows.length;
  box.hidden = !show;
  const all = box.querySelector('input[value="all"]');
  if (all) all.checked = true;
  const nf = (n) => (typeof formatNumber === "function" ? formatNumber(n) : String(n));
  document.getElementById("pdf-scope-all").textContent = `(${nf(PdfFieldsState.rows.length)})`;
  document.getElementById("pdf-scope-page").textContent = show ? `(${nf(page.length)})` : "";
}

/** Lignes à exporter selon le choix de l'utilisateur dans la fenêtre. */
function getFieldsScopeRows() {
  const box = document.getElementById("pdf-fields-scope");
  const page = PdfFieldsState.scope && PdfFieldsState.scope.pageRows;
  const chosen = box && !box.hidden ? box.querySelector('input[name="pdf-fields-scope"]:checked') : null;
  return chosen && chosen.value === "page" && page ? page : PdfFieldsState.rows;
}

/** Textes de la fenêtre selon le format (nombre de champs libre ; texte prévu pour un éventuel maximum). */
function applyFieldsModalTexts() {
  const fmt = EXPORT_FIELD_FORMATS[PdfFieldsState.format];
  const free = !Number.isFinite(fmt.max);
  const doc = PdfFieldsState.format === "docx" ? "le document Word" : PdfFieldsState.format === "xlsx" ? "le fichier Excel" : `le ${fmt.name}`;
  const title = document.getElementById("modal-pdf-fields-title");
  const hint = document.querySelector("#modal-pdf-fields .pdf-fields-hint");
  const confirmBtn = document.getElementById("btn-pdf-fields-confirm");
  const allBtn = document.querySelector('#modal-pdf-fields [data-fields-preset="all"]');
  if (title) title.textContent = `Choisir les champs à exporter (${fmt.name}${free ? "" : `, ${fmt.min} à ${fmt.max}`})`;
  if (hint) {
    hint.textContent = free
      ? `Cochez les champs à inclure dans ${doc}. Ils seront exportés dans l'ordre indiqué ci-dessous ; utilisez les flèches pour le modifier.`
      : `Cochez de ${fmt.min} à ${fmt.max} champs : ils apparaîtront dans ${doc}, dans l'ordre indiqué ci-dessous. Utilisez les flèches pour le modifier.`;
  }
  if (confirmBtn) confirmBtn.textContent = fmt.confirm;
  if (allBtn) allBtn.hidden = !free; // « Tout cocher » impossible avec un maximum (PDF, Word)
}

/** Présélection : colonnes actuellement AFFICHÉES à l'écran (dans la limite du maximum). */
function defaultFieldSelection(headers, tableKey, max) {
  let idx = typeof ColumnManager !== "undefined" ? ColumnManager.visibleHeaderIndexes(tableKey, headers) : null;
  if (!idx) idx = headers.map((_, i) => i);
  return idx.slice(0, Number.isFinite(max) ? max : idx.length);
}

/**
 * Ouvre la modale de sélection des champs (sans limite), dans l'ordre choisi.
 * Format PDF, ou Word quand le menu « Exporter » le demande (ExportFormat, export-menu.js).
 */
function openPdfFieldsModal(headers, rows, title, filtersLine, tableKey, scope) {
  const format = ExportFormat.take("pdf") === "docx" ? "docx" : "pdf";
  return openFieldsModal(format, headers, rows, title, filtersLine, tableKey, scope);
}

/** Export CSV (ou Excel, demandé par le menu « Exporter ») : même fenêtre, sans limite de champs. */
function openCsvFieldsModal(headers, rows, title, tableKey, scope) {
  const format = ExportFormat.take("csv") === "xlsx" ? "xlsx" : "csv";
  return openFieldsModal(format, headers, rows, title, "", tableKey, scope);
}

function openFieldsModal(format, headers, rows, title, filtersLine, tableKey, scope) {
  PdfFieldsState.format = format;
  PdfFieldsState.min = EXPORT_FIELD_FORMATS[format].min;
  PdfFieldsState.max = EXPORT_FIELD_FORMATS[format].max;
  PdfFieldsState.tableKey = tableKey || "";
  PdfFieldsState.headers = headers;
  PdfFieldsState.rows = rows;
  PdfFieldsState.title = title;
  PdfFieldsState.filtersLine = filtersLine;
  PdfFieldsState.scope = scope || null;
  PdfFieldsState.selected = defaultFieldSelection(headers, tableKey, PdfFieldsState.max);
  applyFieldsScope();
  applyFieldsModalTexts();
  renderPdfFieldsModalLists();

  const modalEl = document.getElementById("modal-pdf-fields");
  if (modalEl && window.bootstrap) {
    // Bootstrap n'empile pas automatiquement les modales : lorsqu'un export
    // part d'un détail KPI, la seconde modale doit rester visible et prendre
    // le focus sans fermer la première.
    const parentModal = Array.from(document.querySelectorAll(".modal.show")).find((el) => el !== modalEl);
    modalEl.dataset.returnFocusModal = parentModal?.id || "";
    modalEl.classList.toggle("modal--stacked", Boolean(parentModal));
    window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }
}

function initPdfFieldsModal() {
  const avail = document.getElementById("pdf-fields-available");
  const selectedList = document.getElementById("pdf-fields-selected");
  const confirmBtn = document.getElementById("btn-pdf-fields-confirm");
  if (!avail || !selectedList || !confirmBtn) return;

  const modalEl = document.getElementById("modal-pdf-fields");
  modalEl?.addEventListener("shown.bs.modal", () => {
    // Export lancé pendant l'animation d'ouverture (Bootstrap ignore alors hide()) : on ferme maintenant.
    if (modalEl.dataset.hideRequested) {
      window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
      return;
    }
    if (modalEl.classList.contains("modal--stacked")) {
      document.querySelectorAll(".modal-backdrop").forEach((backdrop, index, all) => {
        backdrop.classList.toggle("modal-backdrop--stacked", index === all.length - 1);
      });
    }
    confirmBtn.focus();
  });
  modalEl?.addEventListener("hidden.bs.modal", () => {
    delete modalEl.dataset.hideRequested;
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => backdrop.classList.remove("modal-backdrop--stacked"));
    const parent = document.getElementById(modalEl.dataset.returnFocusModal || "");
    modalEl.classList.remove("modal--stacked");
    modalEl.dataset.returnFocusModal = "";
    if (parent?.classList.contains("show")) {
      const focusTarget = parent.querySelector("button, input, [tabindex]:not([tabindex='-1'])");
      focusTarget?.focus();
    }
  });

  avail.addEventListener("change", (e) => {
    const input = e.target.closest("input[data-field-index]");
    if (!input) return;
    const idx = Number(input.dataset.fieldIndex);
    if (input.checked) {
      if (PdfFieldsState.selected.length >= PdfFieldsState.max) {
        input.checked = false;
        return;
      }
      PdfFieldsState.selected.push(idx);
    } else {
      PdfFieldsState.selected = PdfFieldsState.selected.filter((i) => i !== idx);
    }
    renderPdfFieldsModalLists();
  });

  modalEl?.addEventListener("click", (e) => {
    const preset = e.target.closest("[data-fields-preset]");
    if (!preset) return;
    const all = PdfFieldsState.headers.map((_, i) => i);
    const max = PdfFieldsState.max;
    PdfFieldsState.selected =
      preset.dataset.fieldsPreset === "all"
        ? all
        : preset.dataset.fieldsPreset === "none"
        ? []
        : defaultFieldSelection(PdfFieldsState.headers, PdfFieldsState.tableKey, max);
    renderPdfFieldsModalLists();
  });

  selectedList.addEventListener("click", (e) => {
    const moveBtn = e.target.closest("button[data-move]");
    const removeBtn = e.target.closest(".pdf-field-remove");
    if (moveBtn) {
      const idx = Number(moveBtn.dataset.fieldIndex);
      const pos = PdfFieldsState.selected.indexOf(idx);
      const swapPos = pos + (moveBtn.dataset.move === "up" ? -1 : 1);
      if (swapPos >= 0 && swapPos < PdfFieldsState.selected.length) {
        [PdfFieldsState.selected[pos], PdfFieldsState.selected[swapPos]] = [
          PdfFieldsState.selected[swapPos],
          PdfFieldsState.selected[pos]
        ];
        renderPdfFieldsModalLists();
      }
    } else if (removeBtn) {
      const idx = Number(removeBtn.dataset.fieldIndex);
      PdfFieldsState.selected = PdfFieldsState.selected.filter((i) => i !== idx);
      renderPdfFieldsModalLists();
    }
  });

  confirmBtn.addEventListener("click", async () => {
    if (PdfFieldsState.selected.length < PdfFieldsState.min) {
      const fmt = EXPORT_FIELD_FORMATS[PdfFieldsState.format];
      notify(
        fmt.min <= 1
          ? "Sélectionnez au moins un champ à exporter."
          : `Sélectionnez au moins ${fmt.min} champs pour générer le ${fmt.name === "Word" ? "document Word" : fmt.name}.`,
        "warning"
      );
      return;
    }
    const modalEl = document.getElementById("modal-pdf-fields");
    if (modalEl && window.bootstrap) {
      modalEl.dataset.hideRequested = "1"; // effacé à la fermeture effective (hidden.bs.modal)
      window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    }
    const selectedHeaders = PdfFieldsState.selected.map((i) => PdfFieldsState.headers[i]);
    const baseRows = getFieldsScopeRows(); // toutes les lignes filtrées, ou la page affichée
    const pageOnly = baseRows !== PdfFieldsState.rows;
    const selectedRows = baseRows.map((row) => PdfFieldsState.selected.map((i) => row[i]));
    const fileOptions = { noPeriod: !!(PdfFieldsState.scope && PdfFieldsState.scope.noPeriod) };
    if (PdfFieldsState.format === "csv") {
      downloadCsvRows(selectedHeaders, selectedRows, PdfFieldsState.title, fileOptions);
      return;
    }
    if (PdfFieldsState.format === "xlsx") {
      await downloadXlsxRows(selectedHeaders, selectedRows, PdfFieldsState.title, fileOptions);
      return;
    }
    // Pied du PDF / Word : le nombre de lignes exportées suit le choix (toutes / page affichée).
    const n = selectedRows.length;
    const filtersLine = pageOnly
      ? PdfFieldsState.filtersLine.replace(
          /[\d\s\u202f\u00a0]+(ligne|alerte)s? exportée?s?/,
          `${formatNumber(n)} $1${n > 1 ? "s" : ""} exportée${n > 1 ? "s" : ""} (page affichée)`
        )
      : PdfFieldsState.filtersLine;
    if (PdfFieldsState.format === "docx") {
      await generateAndDownloadDocx(selectedHeaders, selectedRows, PdfFieldsState.title, filtersLine, fileOptions);
      return;
    }
    await generateAndDownloadPdf(selectedHeaders, selectedRows, PdfFieldsState.title, filtersLine);
  });
}

/**
 * Point d'entrée commun à tous les boutons "Exporter en PDF" : lit le
 * tableau actuellement affiché (colonnes/valeurs/tri/filtre/recherche en
 * cours, comme avant), calcule la ligne de filtres, puis ouvre la modale
 * de sélection des champs (max 5, ordre libre) avant toute génération.
 */
function exportTablePdf(tbodyId, title, searchInputId) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  const table = tbody.closest("table");
  if (!table) return;

  const headers = getPdfTableHeaders(table);
  const rows = getVisiblePdfRows(tbody).map((tr) =>
    getPdfExportCells(table, tr).map((td) => formatPdfNumber(td.textContent.trim()))
  );

  if (!rows.length) {
    notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }

  // Filtres actuellement appliqués : période globale du tableau de bord +
  // recherche en cours sur ce tableau (le tri/l'ordre courant est déjà
  // reflété par l'ordre des lignes visibles lues dans le DOM ci-dessus).
  const periodLabel = typeof getPeriodLabel === "function" ? getPeriodLabel() : null;
  const searchInput = searchInputId ? document.getElementById(searchInputId) : null;
  const searchValue = searchInput && searchInput.value ? searchInput.value.trim() : "";
  const filterParts = [];
  if (periodLabel) filterParts.push(`Période : ${periodLabel}`);
  filterParts.push(searchValue ? `Recherche : "${searchValue}"` : "Recherche : aucune");
  filterParts.push(`${rows.length} ligne${rows.length > 1 ? "s" : ""} exportée${rows.length > 1 ? "s" : ""}`);
  const filtersLine = filterParts.join("   •   ");

  openPdfFieldsModal(headers, rows, title, filtersLine, tbodyId);
}

function initPdfExportButtons() {
  // [data-pdf-custom] : export PDF entièrement repris pour un module précis
  // (voir Facturation → assets/js/export-pdf-facturation.js), qui gère son
  // propre binding de clic et sa propre modale. Exclu ici pour ne jamais
  // faire doublon avec le flux générique basé sur le DOM ci-dessus — tous
  // les autres exports PDF de l'application restent strictement inchangés.
  document.querySelectorAll(".btn-export-pdf[data-pdf-table]:not([data-pdf-custom])").forEach((btn) => {
    if (btn.dataset.pdfBound) return;
    btn.dataset.pdfBound = "1";
    btn.addEventListener("click", () => {
      exportTablePdf(btn.dataset.pdfTable, btn.dataset.pdfTitle || "Export", btn.dataset.pdfSearch);
    });
  });
  initPdfFieldsModal();
}

// Les boutons sont statiques dans le panel__header (jamais recréés par
// innerHTML lors des re-rendus de tableau) : un seul binding au chargement
// suffit. On protège malgré tout via readyState pour éviter tout souci
// d'ordre de chargement de script.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initPdfExportButtons);
} else {
  initPdfExportButtons();
}
