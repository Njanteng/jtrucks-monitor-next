/**
 * JTrucks Monitor — Export PDF Facturation (REPRISE COMPLÈTE)
 *
 * Contrairement à export-pdf.js (générique, DOM), cet export est
 * ENTIÈREMENT reconstruit à partir des données JavaScript :
 *   - jamais de lecture du DOM / du tableau HTML affiché à l'écran ;
 *   - jamais d'export du tableau Master/Detail développé ;
 *   - les colonnes des factures ET des lignes de facture (facturelignes)
 *     sont choisies par l'utilisateur puis rendues directement depuis les
 *     objets JS (Store.data.factures / row.facturelignes).
 *
 * Portée stricte : uniquement le bouton "Exporter en PDF" de
 * Facturation → Liste des factures (voir data-pdf-custom="facturation"
 * dans index.html). Aucun autre module, aucun autre export PDF, aucun
 * export CSV n'est modifié par ce fichier.
 */

/**
 * Valeur formatée pour affichage PDF, à partir d'un champ FormSolution
 * brut. Réutilise exactement le même formatage que le reste de
 * l'application (formatDynamicCellValue / inferDynamicCellType —
 * tables.js) : montants avec unité ("630 000 FCFA"), dates JJ/MM/AAAA,
 * booléens Oui/Non, valeurs manquantes "—". Les colonnes de type "badge"
 * (Statut, Décision…) sont affichées en texte brut (pas de puce colorée
 * dans un PDF).
 */
/**
 * Valeur PDF d'une cellule facture : même formatage que le tableau
 * (types badge convertis en texte brut, valeurs manquantes "—"), avec cas
 * particulier de la colonne calculée CLIENT (fusion CODE + CLIENT à
 * l'affichage — lue ici depuis la ligne source).
 */
function formatFacturationPdfValue(value, key, row) {
  if (key === "client_code_nom" && row) {
    return cleanPdfCellText(formatFactureClientCell(row));
  }
  let type = inferDynamicCellType(key);
  if (type === "badge") type = "text";
  const formatted = formatDynamicCellValue(value, type, key, null, true);
  return cleanPdfCellText(formatted);
}

/**
 * ══════════════════════════════════════════════════════════════════
 * État de la modale de sélection des champs (2 sections indépendantes).
 * ══════════════════════════════════════════════════════════════════
 */
const FacturationPdfState = {
  format: "pdf", // "pdf" ou "docx" (Word, demandé par le menu « Exporter »)
  rows: [], // factures sources (déjà filtrées période + recherche en cours)
  filtersLine: "",
  factureHeaders: [], // clés brutes disponibles (facture)
  factureSelected: [],
  ligneHeaders: [], // clés brutes disponibles (facturelignes)
  ligneSelected: []
};

/** Toutes les lignes de facture (facturelignes) des factures actuellement exportées. */
function collectAllFacturelignes(rows) {
  const all = [];
  (rows || []).forEach((r) => {
    if (Array.isArray(r.facturelignes)) all.push(...r.facturelignes);
  });
  return all;
}

/**
 * Filtre les factures sources selon la recherche actuellement saisie dans
 * la barre de recherche du tableau Facturation (mêmes colonnes que celles
 * affichées à l'écran, comparées sur leur valeur déjà formatée) — permet
 * de garder le même comportement "j'exporte ce que je vois" qu'avant,
 * sans jamais lire le DOM.
 */
function filterFacturationRowsBySearch(rows, factureColumns) {
  const input = document.getElementById("search-facturation");
  const query = input && input.value ? stripAccents(input.value.trim()).toLowerCase() : "";
  if (!query) return rows;
  return (rows || []).filter((row) =>
    factureColumns.some((c) => {
      const formatted = formatFacturationPdfValue(row[c], c, row);
      return stripAccents(formatted).toLowerCase().includes(query);
    })
  );
}

function renderFacturationPdfFieldLists() {
  const renderSection = (availId, selectedId, headers, selected, min, labelModuleKey) => {
    const avail = document.getElementById(availId);
    const selList = document.getElementById(selectedId);
    if (!avail || !selList) return;

    avail.innerHTML = headers
      .map((h, i) => {
        const checked = selected.includes(i);
        const maxReached = false; // plus de maximum de champs
        return `<label class="pdf-field-check${maxReached ? " pdf-field-check--disabled" : ""}">
          <input type="checkbox" data-section="${availId}" data-field-index="${i}" ${checked ? "checked" : ""} ${maxReached ? "disabled" : ""} />
          <span>${getColumnHeaderLabel(labelModuleKey, h)}</span>
        </label>`;
      })
      .join("");

    selList.innerHTML = selected.length
      ? selected
          .map(
            (i, pos) => `<li class="pdf-field-selected-item">
              <span class="pdf-field-selected-order">${pos + 1}</span>
              <span class="pdf-field-selected-name">${getColumnHeaderLabel(labelModuleKey, headers[i])}</span>
              <span class="pdf-field-selected-actions">
                <button type="button" class="pdf-field-move" data-section="${selectedId}" data-move="up" data-field-index="${i}" ${pos === 0 ? "disabled" : ""} title="Monter"><i class="bi bi-arrow-up"></i></button>
                <button type="button" class="pdf-field-move" data-section="${selectedId}" data-move="down" data-field-index="${i}" ${pos === selected.length - 1 ? "disabled" : ""} title="Descendre"><i class="bi bi-arrow-down"></i></button>
                <button type="button" class="pdf-field-remove" data-section="${selectedId}" data-field-index="${i}" title="Retirer"><i class="bi bi-x-lg"></i></button>
              </span>
            </li>`
          )
          .join("")
      : `<li class="pdf-field-selected-empty">Aucun champ sélectionné</li>`;

    void min;
  };

  renderSection("pdf-facture-fields-available", "pdf-facture-fields-selected", FacturationPdfState.factureHeaders, FacturationPdfState.factureSelected, 3, "facturation_principale");
  renderSection("pdf-lignes-fields-available", "pdf-lignes-fields-selected", FacturationPdfState.ligneHeaders, FacturationPdfState.ligneSelected, 1, "facturelignes");

  const confirmBtn = document.getElementById("btn-pdf-facturation-confirm");
  if (confirmBtn) {
    // Au moins 1 champ de lignes requis UNIQUEMENT si des champs existent
    // réellement (si aucune facture exportée n'a de facturelignes, il n'y a
    // simplement rien à cocher — le PDF affichera alors "Aucune ligne de
    // facture" pour chaque facture, sans bloquer la génération).
    const ligneOk = FacturationPdfState.ligneHeaders.length === 0 || FacturationPdfState.ligneSelected.length >= 1;
    confirmBtn.disabled = FacturationPdfState.factureSelected.length < 1 || !ligneOk;
  }
}

/** Ouvre la modale de sélection des champs (facture + lignes de facture), pour un PDF ou un document Word. */
function openFacturationPdfExportModal() {
  const format = ExportFormat.take("pdf") === "docx" ? "docx" : "pdf";
  const sourceRows = typeof getFacturationExportRows === "function" ? getFacturationExportRows() : [];
  const factureHeaders = collectDynamicColumns(sourceRows, "facturation_principale");
  const rows = filterFacturationRowsBySearch(sourceRows, factureHeaders);

  if (!rows.length) {
    notify("Aucune facture à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }

  const allLignes = collectAllFacturelignes(rows);
  const ligneHeaders = collectDynamicColumns(allLignes, "facturelignes");

  FacturationPdfState.format = format;
  FacturationPdfState.rows = rows;
  FacturationPdfState.factureHeaders = factureHeaders;
  FacturationPdfState.factureSelected = factureHeaders.slice(0, Math.min(5, factureHeaders.length)).map((_, i) => i);
  FacturationPdfState.ligneHeaders = ligneHeaders;
  FacturationPdfState.ligneSelected = ligneHeaders.slice(0, Math.min(8, ligneHeaders.length)).map((_, i) => i);

  const periodLabel = typeof getPeriodLabel === "function" ? getPeriodLabel() : null;
  const searchInput = document.getElementById("search-facturation");
  const searchValue = searchInput && searchInput.value ? searchInput.value.trim() : "";
  const filterParts = [];
  if (periodLabel) filterParts.push(`Période : ${periodLabel}`);
  filterParts.push(searchValue ? `Recherche : "${searchValue}"` : "Recherche : aucune");
  filterParts.push(`${rows.length} facture${rows.length > 1 ? "s" : ""} exportée${rows.length > 1 ? "s" : ""}`);
  FacturationPdfState.filtersLine = filterParts.join("   •   ");

  renderFacturationPdfFieldLists();
  const isWord = format === "docx";
  const titleEl = document.getElementById("modal-pdf-fields-facturation-title");
  if (titleEl) titleEl.textContent = isWord ? "Export Word — Facturation" : "Export PDF — Facturation";
  const confirmEl = document.getElementById("btn-pdf-facturation-confirm");
  if (confirmEl) confirmEl.textContent = isWord ? "Générer le document Word" : "Générer le PDF";

  const modalEl = document.getElementById("modal-pdf-fields-facturation");
  if (modalEl && window.bootstrap) {
    window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }
}

function initFacturationPdfFieldsModal() {
  const modalEl = document.getElementById("modal-pdf-fields-facturation");
  const confirmBtn = document.getElementById("btn-pdf-facturation-confirm");
  if (!modalEl || !confirmBtn) return;

  // Export lancé pendant l'animation d'ouverture (Bootstrap ignore alors hide()) : fermeture à la fin de l'animation.
  modalEl.addEventListener("shown.bs.modal", () => {
    if (modalEl.dataset.hideRequested) window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
  });
  modalEl.addEventListener("hidden.bs.modal", () => delete modalEl.dataset.hideRequested);

  modalEl.addEventListener("click", (e) => {
    const checkbox = e.target.closest("input[data-field-index][data-section]");
    if (checkbox) {
      const section = checkbox.dataset.section;
      const idx = Number(checkbox.dataset.fieldIndex);
      const isFacture = section === "pdf-facture-fields-available";
      const selectedArr = isFacture ? FacturationPdfState.factureSelected : FacturationPdfState.ligneSelected;
      if (checkbox.checked) {
        selectedArr.push(idx);
      } else {
        const pos = selectedArr.indexOf(idx);
        if (pos >= 0) selectedArr.splice(pos, 1);
      }
      renderFacturationPdfFieldLists();
      return;
    }

    const moveBtn = e.target.closest("button[data-move][data-section]");
    if (moveBtn) {
      const isFacture = moveBtn.dataset.section === "pdf-facture-fields-selected";
      const selectedArr = isFacture ? FacturationPdfState.factureSelected : FacturationPdfState.ligneSelected;
      const idx = Number(moveBtn.dataset.fieldIndex);
      const pos = selectedArr.indexOf(idx);
      const swapPos = pos + (moveBtn.dataset.move === "up" ? -1 : 1);
      if (pos >= 0 && swapPos >= 0 && swapPos < selectedArr.length) {
        [selectedArr[pos], selectedArr[swapPos]] = [selectedArr[swapPos], selectedArr[pos]];
        renderFacturationPdfFieldLists();
      }
      return;
    }

    const removeBtn = e.target.closest(".pdf-field-remove[data-section]");
    if (removeBtn) {
      const isFacture = removeBtn.dataset.section === "pdf-facture-fields-selected";
      const selectedArr = isFacture ? FacturationPdfState.factureSelected : FacturationPdfState.ligneSelected;
      const idx = Number(removeBtn.dataset.fieldIndex);
      const pos = selectedArr.indexOf(idx);
      if (pos >= 0) selectedArr.splice(pos, 1);
      renderFacturationPdfFieldLists();
    }
  });

  confirmBtn.addEventListener("click", async () => {
    const ligneOk = FacturationPdfState.ligneHeaders.length === 0 || FacturationPdfState.ligneSelected.length >= 1;
    if (FacturationPdfState.factureSelected.length < 1 || !ligneOk) return;
    if (window.bootstrap) {
      modalEl.dataset.hideRequested = "1"; // effacé à la fermeture effective (hidden.bs.modal)
      window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    }

    const factureFieldKeys = FacturationPdfState.factureSelected.map((i) => FacturationPdfState.factureHeaders[i]);
    const ligneFieldKeys = FacturationPdfState.ligneSelected.map((i) => FacturationPdfState.ligneHeaders[i]);

    const generate = FacturationPdfState.format === "docx" ? generateFacturationDocx : generateFacturationPdf;
    await generate(FacturationPdfState.rows, factureFieldKeys, ligneFieldKeys, FacturationPdfState.filtersLine);
  });
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Génération du PDF Facturation, entièrement à partir des données JS.
 * Reprend le même fond de page / mêmes marges / même typographie que
 * generateAndDownloadPdf() (export-pdf.js) pour une charte identique,
 * mais construit un document Facture → Lignes de facture → Facture
 * suivante, au lieu d'un unique tableau à plat.
 * ══════════════════════════════════════════════════════════════════
 */
async function generateFacturationPdf(rows, factureFieldKeys, ligneFieldKeys, filtersLine) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  // Le tableau des lignes de facture est le seul élément large du document :
  // c'est donc son nombre de colonnes qui pilote l'orientation (même règle
  // que les autres exports : 3-5 colonnes portrait, 6-8+ colonnes paysage).
  const orientation = ligneFieldKeys.length >= 6 ? "landscape" : "portrait";
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const {
    left: marginLeft,
    right: marginRight,
    top: marginTop,
    bottom: marginBottom
  } = await applyPdfPageTemplate(doc, orientation);
  const contentWidth = pageWidth - marginLeft - marginRight;

  const now = new Date();
  const dateStr = `${now.toLocaleDateString("fr-FR")} ${now.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;

  doc.setFontSize(14);
  doc.setFont(undefined, "bold");
  doc.setTextColor(30);
  doc.text("JTrucks Monitor — Facturation", marginLeft, marginTop);

  doc.setFontSize(9);
  doc.setFont(undefined, "normal");
  doc.setTextColor(120);
  doc.text(`Généré le ${dateStr}`, marginLeft, marginTop + 16);
  if (filtersLine) doc.text(cleanPdfCellText(filtersLine), marginLeft, marginTop + 30);
  doc.setTextColor(0);

  let y = marginTop + 54;
  const lineHeight = 14;
  const bottomLimit = pageHeight - marginBottom;

  const ensureSpace = (needed) => {
    if (y + needed > bottomLimit) {
      doc.addPage();
      y = marginTop;
    }
  };

  rows.forEach((row, rowIndex) => {
    // Bloc "informations principales" : au moins l'espace des lignes
    // d'en-tête + le titre "Lignes de facture" + une marge de sécurité.
    ensureSpace(factureFieldKeys.length * lineHeight + 40);

    factureFieldKeys.forEach((key) => {
      const label = getColumnHeaderLabel("facturation_principale", key);
      const value = formatFacturationPdfValue(row[key], key, row);
      doc.setFontSize(10);
      doc.setFont(undefined, "bold");
      doc.setTextColor(30);
      const labelText = `${label} : `;
      doc.text(labelText, marginLeft, y);
      const labelWidth = doc.getTextWidth(labelText);
      doc.setFont(undefined, "normal");
      doc.setTextColor(20);
      doc.text(value, marginLeft + labelWidth, y);
      y += lineHeight;
    });

    y += 6;
    doc.setFontSize(10.5);
    doc.setFont(undefined, "bold");
    doc.setTextColor(37, 99, 235);
    doc.text("Lignes de facture", marginLeft, y);
    doc.setTextColor(0);
    y += 12;

    const detailRows = Array.isArray(row.facturelignes) ? row.facturelignes : [];

    if (!detailRows.length) {
      doc.setFontSize(9);
      doc.setFont(undefined, "italic");
      doc.setTextColor(140);
      doc.text("Aucune ligne de facture", marginLeft, y);
      doc.setTextColor(0);
      doc.setFont(undefined, "normal");
      y += lineHeight + 10;
    } else {
      const head = [ligneFieldKeys.map((k) => humanizeFieldKey(k))];
      const body = detailRows.map((ligne) => ligneFieldKeys.map((k) => formatFacturationPdfValue(ligne[k], k)));

      doc.autoTable({
        head,
        body,
        startY: y,
        margin: { left: marginLeft, right: marginRight, top: marginTop, bottom: marginBottom },
        styles: { ...exportTableStyle(ligneFieldKeys.length, orientation), overflow: "linebreak" },
        headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
        alternateRowStyles: { fillColor: [245, 247, 250] }
      });

      y = doc.lastAutoTable.finalY + 20;
    }

    if (rowIndex < rows.length - 1) {
      ensureSpace(20);
      doc.setDrawColor(220);
      doc.line(marginLeft, y, marginLeft + contentWidth, y);
      y += 20;
    }
  });

  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Page ${i} / ${totalPages}`, pageWidth - marginRight - 50, pageHeight - marginBottom + 30);
  }

  const filename = `facturation_${now.toISOString().slice(0, 10)}.pdf`;
  doc.save(filename);
}

function initFacturationPdfExportButton() {
  const btn = document.querySelector('.btn-export-pdf[data-pdf-custom="facturation"]');
  if (!btn || btn.dataset.pdfCustomBound) return;
  btn.dataset.pdfCustomBound = "1";
  btn.addEventListener("click", () => openFacturationPdfExportModal());
  initFacturationPdfFieldsModal();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initFacturationPdfExportButton);
} else {
  initFacturationPdfExportButton();
}
