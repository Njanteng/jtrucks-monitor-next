/**
 * JTrucks Monitor — Composant générique pour les nouvelles sections
 * Statistiques (Direction Générale) : tableau avec Recherche + Tri +
 * Pagination + Export CSV + Export PDF.
 *
 * Ce composant n'existait pas dans l'application (les tableaux existants
 * — Commandes, Voyages, Caisse… — n'ont ni tri ni pagination, seulement
 * Recherche + Export CSV/PDF). Il est ajouté UNE SEULE FOIS ici et
 * réutilisé par les 7 nouvelles sections, plutôt que dupliqué : c'est de
 * la plomberie d'affichage (UI), pas une nouvelle logique métier — les
 * données elles-mêmes proviennent toujours des fonctions compute*() de
 * metrics.js, seules sources de vérité pour les valeurs affichées (voir
 * "cohérence tableau/graphique" ci-dessous).
 *
 * Réutilise :
 *   - renderTable() / updateSearchCount() (tables.js) pour le rendu des
 *     lignes de la page courante ;
 *   - downloadCsvRows() (export-csv.js) et openPdfFieldsModal() /
 *     generateAndDownloadPdf() (export-pdf.js) pour les exports — mêmes
 *     moteurs que le reste de l'application (même format CSV avec BOM/
 *     point-virgule, même PDF A4 avec fond de page et modale de choix des
 *     champs). Seule la SOURCE des lignes change : le jeu de données
 *     JS complet (filtré par la recherche, trié), et non le DOM déjà
 *     paginé — afin que l'export porte toujours sur l'ensemble des
 *     résultats, jamais uniquement la page affichée à l'écran.
 */

/**
 * @param {Object} config
 * @param {string} config.tbodyId
 * @param {string} config.theadId       - <thead> contenant des <th data-sort-key="...">
 * @param {string} [config.searchInputId]
 * @param {string} [config.countId]
 * @param {string} [config.paginationId]
 * @param {Array}  config.columns       - [{ key, label, type, numeric, format(raw,row) }]
 * @param {Function} config.getRows     - () => tableau d'objets bruts (une entrée par ligne)
 * @param {string} [config.csvBtnId]
 * @param {string} [config.pdfBtnId]
 * @param {string} [config.title]
 * @param {number} [config.pageSize=10]
 * @param {string} [config.defaultSortKey]
 * @param {string} [config.defaultSortDir="desc"]
 * @returns {Function} render() — à appeler à chaque jtrucks:data-ready
 */
function initStatTable(config) {
  const {
    tbodyId,
    theadId,
    searchInputId,
    countId,
    paginationId,
    columns,
    getRows,
    csvBtnId,
    pdfBtnId,
    title,
    pageSize = 10,
    defaultSortKey = null,
    defaultSortDir = "desc"
  } = config;

  const state = {
    search: "",
    sortKey: defaultSortKey,
    sortDir: defaultSortDir,
    page: 1
  };

  function formatCell(row, col) {
    const raw = row[col.key];
    if (col.format) return col.format(raw, row);
    return raw === null || raw === undefined || raw === "" ? "—" : raw;
  }

  function applySearch(rows) {
    if (!state.search) return rows;
    const q = stripAccents(state.search).toLowerCase();
    return rows.filter((r) =>
      columns.some((c) => stripAccents(String(formatCell(r, c) ?? "")).toLowerCase().includes(q))
    );
  }

  function applySort(rows) {
    if (!state.sortKey) return rows;
    const col = columns.find((c) => c.key === state.sortKey);
    if (!col) return rows;
    const dir = state.sortDir === "asc" ? 1 : -1;
    return rows.slice().sort((a, b) => {
      const av = a[state.sortKey];
      const bv = b[state.sortKey];
      if (col.numeric) {
        const an = av === null || av === undefined ? -Infinity : av;
        const bn = bv === null || bv === undefined ? -Infinity : bv;
        return (an - bn) * dir;
      }
      return String(av ?? "").localeCompare(String(bv ?? ""), "fr") * dir;
    });
  }

  function updateSortIndicators(thead) {
    if (!thead) return;
    thead.querySelectorAll("th[data-sort-key]").forEach((th) => {
      const icon = th.querySelector(".stat-th-icon");
      const active = th.dataset.sortKey === state.sortKey;
      th.classList.toggle("is-sorted", active);
      if (icon) {
        icon.className = `bi stat-th-icon ${
          active ? (state.sortDir === "asc" ? "bi-sort-up" : "bi-sort-down") : "bi-arrow-down-up"
        }`;
      }
    });
  }

  function renderPagination(page, totalPages, total) {
    const el = paginationId ? document.getElementById(paginationId) : null;
    if (!el) return;
    if (totalPages <= 1) {
      el.innerHTML = total
        ? `<span class="stat-pagination__count">${formatNumber(total)} résultat${total > 1 ? "s" : ""}</span>`
        : "";
      return;
    }
    el.innerHTML = `
      <span class="stat-pagination__count">${formatNumber(total)} résultat${total > 1 ? "s" : ""}</span>
      <div class="stat-pagination__nav">
        <button type="button" class="stat-pagination__btn" data-page="prev" ${page <= 1 ? "disabled" : ""} aria-label="Page précédente">
          <i class="bi bi-chevron-left"></i>
        </button>
        <span class="stat-pagination__label">Page ${page} / ${totalPages}</span>
        <button type="button" class="stat-pagination__btn" data-page="next" ${page >= totalPages ? "disabled" : ""} aria-label="Page suivante">
          <i class="bi bi-chevron-right"></i>
        </button>
      </div>`;

    const prevBtn = el.querySelector('[data-page="prev"]');
    const nextBtn = el.querySelector('[data-page="next"]');
    if (prevBtn) prevBtn.addEventListener("click", () => { state.page -= 1; render(); });
    if (nextBtn) nextBtn.addEventListener("click", () => { state.page += 1; render(); });
  }

  function render() {
    const allRows = getRows() || [];
    let rows = applySearch(allRows);
    rows = applySort(rows);

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;
    const pageRows = rows.slice((state.page - 1) * pageSize, state.page * pageSize);

    const displayRows = pageRows.map((r) => {
      const o = {};
      columns.forEach((c) => { o[c.key] = formatCell(r, c); });
      return o;
    });
    // Convention numérique globale : le flag numeric des colonnes est
    // propagé vers le type "num" (alignement à droite automatique), afin que
    // cellules et en-têtes soient cohérents (l'en-tête était déjà aligné via
    // statDetailTheadHtml). L'alignement des en-têtes est calculé sur le jeu
    // complet filtré/trié (rows), pas seulement la page courante.
    renderTable(
      tbodyId,
      displayRows,
      columns.map((c) => ({ key: c.key, type: c.numeric ? "num" : c.type })),
      { headerRows: rows }
    );

    updateSearchCount(countId, total);
    renderPagination(state.page, totalPages, total);

    // Jeu de données complet (recherche/tri appliqués, PAS la pagination)
    // utilisé par les exports CSV/PDF ci-dessous — mêmes valeurs affichées
    // à l'écran, jamais recalculées.
    config._exportHeaders = columns.map((c) => c.label);
    config._exportRows = rows.map((r) => columns.map((c) => formatCell(r, c)));
    config._pageExportRows = pageRows.map((r) => columns.map((c) => formatCell(r, c))); // page affichée
  }

  const searchInput = searchInputId ? document.getElementById(searchInputId) : null;
  if (searchInput && !searchInput.dataset.statBound) {
    searchInput.dataset.statBound = "1";
    searchInput.addEventListener("input", () => {
      state.search = searchInput.value.trim();
      state.page = 1;
      render();
    });
  }

  const thead = theadId ? document.getElementById(theadId) : null;
  if (thead && !thead.dataset.statBound) {
    thead.dataset.statBound = "1";
    thead.querySelectorAll("th[data-sort-key]").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sortKey;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = columns.find((c) => c.key === key)?.numeric ? "desc" : "asc";
        }
        state.page = 1;
        updateSortIndicators(thead);
        render();
      });
    });
    updateSortIndicators(thead);
  }

  if (csvBtnId) {
    const btn = document.getElementById(csvBtnId);
    if (btn && !btn.dataset.statBound) {
      btn.dataset.statBound = "1";
      btn.addEventListener("click", () => {
        const csvRows = config._exportRows || [];
        if (!csvRows.length) {
          notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
          return;
        }
        openCsvFieldsModal(config._exportHeaders || [], csvRows, title || "Statistiques", tbodyId, { pageRows: config._pageExportRows });
      });
    }
  }

  if (pdfBtnId) {
    const btn = document.getElementById(pdfBtnId);
    if (btn && !btn.dataset.statBound) {
      btn.dataset.statBound = "1";
      btn.addEventListener("click", () => {
        const rows = config._exportRows || [];
        if (!rows.length) {
          notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
          return;
        }
        const periodLabel = typeof getPeriodLabel === "function" ? getPeriodLabel() : null;
        const filterParts = [];
        if (periodLabel) filterParts.push(`Période : ${periodLabel}`);
        filterParts.push(state.search ? `Recherche : "${state.search}"` : "Recherche : aucune");
        filterParts.push(`${rows.length} ligne${rows.length > 1 ? "s" : ""} exportée${rows.length > 1 ? "s" : ""}`);
        openPdfFieldsModal(config._exportHeaders || [], rows, title || "Statistiques", filterParts.join("   •   "), tbodyId, { pageRows: config._pageExportRows });
      });
    }
  }

  return render;
}
