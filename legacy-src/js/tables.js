/**
 * JTrucks Monitor — Rendu tableaux & listes
 */

function badgeHtml(statut) {
  const cls = statusClass(statut);
  return `<span class="status-badge ${cls}">${statut}</span>`;
}

/**
 * Point 9 — Filtrage des dossiers vides/incomplets.
 * Un enregistrement est considéré "vide" quand, une fois mis en forme pour
 * l'affichage, toutes ses colonnes sont manquantes (chaque render*()
 * remplace déjà une valeur absente par "—" via `|| "—"`). Ce filtre est
 * appliqué au niveau générique renderTable() afin d'être réutilisé
 * automatiquement par toutes les listes de l'application (Commandes,
 * Voyages, Caisse, Carburation, Facturation, Guérite, Administration,
 * Explorateur de données, Statistiques…) sans dupliquer la logique dans
 * chaque render*() spécifique.
 */
function isRowVide(row, columns) {
  return columns.every((col) => {
    const val = row[col.key];
    return val === undefined || val === null || val === "" || val === "—";
  });
}

/* ════════════════════════════════════════════════════════════════════
   CONVENTION GLOBALE — ALIGNEMENT AUTOMATIQUE DES DONNÉES NUMÉRIQUES
   Toute cellule dont la donnée source est numérique est alignée à droite
   (classe .cell-num), quel que soit le nom de la colonne, dans TOUS les
   tableaux : principaux, imbriqués, dynamiques, futurs. Détection par le
   TYPE RÉEL de la donnée (isNumericData, formatters.js) — y compris les
   valeurs déjà formatées ("100 000 FCFA", "1 250 kg", "12,50"). Les
   types money/litres/number/num sont numériques par définition ; les
   badges/statuts, dates et références/identifiants (.ref) ne sont jamais
   alignés automatiquement. Présentation seule : aucune donnée source,
   API ou FormSolution n'est modifiée.
   ════════════════════════════════════════════════════════════════════ */

/** Une colonne est "entièrement numérique" quand toutes ses valeurs non
 * vides sont numériques (scan sur le jeu de lignes fourni — idéalement le
 * jeu complet filtré, pas seulement la page courante). Retourne false pour
 * badge/date/ref ; true par définition pour money/litres/number/num. */
function isNumericColumnValues(rows, key, type, getValue) {
  if (type === "badge" || type === "date" || type === "ref") return false;
  if (type === "money" || type === "litres" || type === "number" || type === "num") return true;
  const read = getValue || ((row, k) => row?.[k]);
  let sawValue = false;
  for (const row of rows || []) {
    const v = read(row, key);
    if (v === undefined || v === null || v === "" || v === "—") continue;
    sawValue = true;
    if (!isNumericData(v)) return false;
  }
  return sawValue;
}

/**
 * Aligne à droite l'en-tête (th.cell-num) des colonnes entièrement
 * numériques d'un tableau à en-tête statique (renderTable ne génère pas le
 * <thead>). Correspondance par data-sort-key quand il existe (tableaux
 * Statistiques), sinon par position — uniquement si le nombre de <th>
 * correspond exactement au nombre de colonnes. Idempotent : la classe est
 * retirée si la colonne cesse d'être entièrement numérique.
 */
function applyNumericHeaderAlignment(tbody, columns, rows) {
  const table = tbody && tbody.closest ? tbody.closest("table") : null;
  const thead = table ? table.querySelector("thead") : null;
  if (!thead || !columns || !columns.length) return;
  const thByKey = new Map();
  thead.querySelectorAll("th[data-sort-key]").forEach((th) => thByKey.set(th.dataset.sortKey, th));
  const thList = Array.from(thead.querySelectorAll("tr > th"));
  const byIndex = thList.length === columns.length;
  columns.forEach((col, i) => {
    const th = thByKey.get(col.key) || (byIndex ? thList[i] : null);
    if (!th) return;
    th.classList.toggle("cell-num", isNumericColumnValues(rows, col.key, col.type));
  });
}

function renderTable(tbodyId, rows, columns, opts) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;

  // Alignement des en-têtes calculé sur le jeu complet (headerRows) plutôt
  // que la seule page courante, pour rester stable entre les pages.
  const headerRows = (opts && opts.headerRows) || rows || [];

  const rowsNonVides = (rows || []).filter((row) => !isRowVide(row, columns));

  if (!rowsNonVides.length) {
    // En-tête (statique ou reconstruit) jamais touché ici : les colonnes
    // restent affichées à zéro résultat, seule la zone des lignes change.
    tbody.innerHTML = `<tr><td colspan="${columns.length}">
      <div class="empty-state"><i class="bi bi-inbox"></i><p>${(opts && opts.emptyMessage) || "Aucune donnée disponible"}</p></div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = rowsNonVides
    .map((row) => {
      const cells = columns
        .map((col) => {
          const val = row[col.key];
          if (col.type === "badge") return `<td>${badgeHtml(val)}</td>`;
          if (col.type === "ref") return `<td class="ref">${val ?? "—"}</td>`;
          if (col.type === "num") return `<td class="cell-num">${val ?? "—"}</td>`;
          // Convention numérique : money/litres/number → numériques par
          // définition (toute la colonne alignée, "—" compris) ; sinon
          // détection par la valeur source, y compris valeur déjà formatée.
          if (
            col.type === "money" ||
            col.type === "litres" ||
            col.type === "number" ||
            isNumericData(val)
          ) {
            return `<td class="${col.type === "mono" ? "mono " : ""}cell-num">${val ?? "—"}</td>`;
          }
          if (col.type === "mono") return `<td class="mono">${val ?? "—"}</td>`;
          return `<td>${val ?? "—"}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  applyNumericHeaderAlignment(tbody, columns, headerRows);
  applyZebraStriping(tbody);
}

/**
 * Zébrage d'affichage — pose la classe .row-alt sur une ligne visible sur
 * deux de chaque tableau (.data-table). Purement cosmétique : aucune donnée,
 * API ni logique métier modifiée. Les lignes de détail Master/Detail
 * (.row-detail) et les lignes masquées par la recherche (display:none) sont
 * ignorées afin que l'alternance ne porte que sur les lignes de données
 * réellement visibles (le zébrage persiste donc après filtrage/recherche).
 * Les <tbody> imbriqués (sous-tableaux Événements → Actions → Motifs, lignes
 * de facture, motifs caisse, matériels guérite…) sont traités récursivement.
 * Le style associé (.data-table .row-alt) est volontairement moins spécifique
 * que :hover et .is-open : survol et ouverture gardent la priorité visuelle.
 */
function applyZebraStriping(tbody) {
  if (!tbody) return;
  let index = 0;
  Array.from(tbody.children).forEach((tr) => {
    if (tr.tagName !== "TR") return;
    if (tr.classList.contains("row-detail")) return;
    if (tr.style.display === "none") return;
    tr.classList.toggle("row-alt", index % 2 === 1);
    index++;
  });
  tbody.querySelectorAll(":scope > tr.row-detail tbody").forEach(applyZebraStriping);
}

/** Valeur brute d'une colonne FIXE (renderTable) formatée pour l'export
 * CSV/PDF — mêmes règles de cellule que renderTable : chaîne telle quelle,
 * booléen → Oui/Non, vide/null → "—". */
function formatFixedCellValue(value, type) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Point 6 — Compteur "XX résultats" associé à une barre de recherche.
 * countId est optionnel pour ne rien casser sur les appels existants.
 */
function updateSearchCount(countId, n) {  if (!countId) return;
  const el = document.getElementById(countId);
  if (!el) return;
  el.textContent = `${formatNumber(n)} résultat${n > 1 ? "s" : ""}`;
}

function bindTableSearch(inputId, tbodyId, countId) {
  const input = document.getElementById(inputId);
  const tbody = document.getElementById(tbodyId);
  if (!input || !tbody) return;

  const apply = () => {
    const q = input.value.trim().toLowerCase();
    // Correctif compteur : "Aucune donnée disponible" ne doit être détecté
    // que via le PLACEHOLDER du tableau PRINCIPAL lui-même (ligne ENFANT
    // DIRECTE du tbody), jamais via un simple sous-tableau Master/Detail
    // imbriqué vide (ex. "Aucune action de décaissement facturable" à
    // l'intérieur d'une ligne développée) — sans quoi le compteur retombe
    // à 0 alors que le tableau principal affiche bien des lignes.
    // Piège : quand un Master/Detail à plusieurs niveaux (ex. "Voyages à
    // facturer" → Actions DECARG) n'a aucune sous-ligne, buildDetailHtml
    // insère directement un <div class="empty-state empty-state--inline">
    // dans <tr class="row-detail"><td>…</td></tr> — soit EXACTEMENT la
    // structure "tr > td > .empty-state" (tr ENFANT DIRECT du tbody), qui
    // matchait donc à tort le sélecteur ci-dessous dès qu'UN SEUL voyage
    // n'avait pas d'action facturable, alors que le tableau principal
    // affichait bien des lignes. Le vrai placeholder "Aucune donnée
    // disponible" du tableau PRINCIPAL n'a jamais la classe modificateur
    // ".empty-state--inline" (réservée aux sous-tableaux imbriqués) : on
    // l'exclut donc explicitement pour ne cibler que le placeholder global.
    const mainEmptyState = tbody.querySelector(":scope > tr > td > .empty-state:not(.empty-state--inline)");
    if (mainEmptyState) {
      updateSearchCount(countId, 0);
      return;
    }
    let visible = 0;
    let lastMainRowVisible = true;
    // Correctif compteur : uniquement les <tr> ENFANTS DIRECTS de CE tbody
    // (tbody.children, jamais tbody.querySelectorAll("tr")) — un sous-tableau
    // Master/Detail imbriqué (Actions DECARG, Motifs, lignes de facture…)
    // a son propre <tbody> avec ses propres <tr>, qui ne doivent jamais être
    // comptés ni masqués par la recherche du tableau PARENT (c'est ce qui
    // provoquait des compteurs incohérents, ex. "13 résultats" pour 4
    // lignes réellement visibles).
    Array.from(tbody.children).forEach((tr) => {
      if (tr.tagName !== "TR") return;
      // Lignes de détail (Master/Detail Facturation) : jamais comptées comme
      // un résultat/une ligne supplémentaire, et jamais visibles si leur
      // facture-parent est masquée par la recherche. Leur ouverture/fermeture
      // (classe .is-open) est décidée ailleurs (clic sur la ligne) : on ne la
      // modifie pas ici, on l'arbitre seulement en cas de recherche active.
      if (tr.classList.contains("row-detail")) {
        tr.style.display = lastMainRowVisible ? "" : "none";
        return;
      }
      const text = tr.textContent.toLowerCase();
      const show = !q || text.includes(q);
      tr.style.display = show ? "" : "none";
      lastMainRowVisible = show;
      if (show) visible++;
    });
    // Zébrage recalculé sur les seules lignes visibles après filtrage.
    applyZebraStriping(tbody);
    updateSearchCount(countId, visible);
  };

  input.addEventListener("input", apply);

  // Le tableau est re-rendu (innerHTML) à chaque nouveau chargement de
  // données (changement de filtre, actualisation) : on réapplique la
  // recherche/le compteur en cours à chaque nouveau rendu.
  const observer = new MutationObserver(apply);
  observer.observe(tbody, { childList: true });

  apply();
}

/**
 * Pagination visuelle (styles .stat-pagination déjà existants) pour les
 * tableaux rendus par renderDynamicTable. Séparée de initStatTable pour
 * pouvoir paginer une liste dynamique (Voyages) sans changer ses colonnes
 * dynamiques ni son expansion Master/Detail.
 */
function renderPaginationNav(paginationId, page, totalPages, total, goTo, sizeCtl) {
  const el = paginationId ? document.getElementById(paginationId) : null;
  if (!el) return;
  // Choix du nombre de lignes par page (25 / 50 / 100) : proposé dès qu'il y a plus de 25 résultats.
  let sizeHtml = "";
  if (sizeCtl && total > ColumnManager.PAGE_SIZES[0]) {
    const sizes = Array.from(new Set([...ColumnManager.PAGE_SIZES, sizeCtl.value])).sort((x, y) => x - y);
    sizeHtml = `<label class="stat-pagination__size">Lignes
      <select class="stat-pagination__select" aria-label="Lignes par page">${sizes
        .map((n) => `<option value="${n}"${n === sizeCtl.value ? " selected" : ""}>${n}</option>`)
        .join("")}</select></label>`;
  }
  const bindSize = () => {
    const sel = el.querySelector(".stat-pagination__select");
    if (sel) sel.addEventListener("change", () => sizeCtl.onChange(Number(sel.value)));
  };
  if (totalPages <= 1) {
    el.innerHTML = total
      ? `<span class="stat-pagination__count">${formatNumber(total)} résultat${total > 1 ? "s" : ""}</span>${sizeHtml}`
      : "";
    bindSize();
    return;
  }
  el.innerHTML = `
    <span class="stat-pagination__count">${formatNumber(total)} résultat${total > 1 ? "s" : ""}</span>
    ${sizeHtml}
    <div class="stat-pagination__nav">
      <button type="button" class="stat-pagination__btn" data-page="prev" ${page <= 1 ? "disabled" : ""} aria-label="Page précédente">
        <i class="bi bi-chevron-left"></i>
      </button>
      <span class="stat-pagination__label">Page ${page} / ${totalPages}</span>
      <button type="button" class="stat-pagination__btn" data-page="next" ${page >= totalPages ? "disabled" : ""} aria-label="Page suivante">
        <i class="bi bi-chevron-right"></i>
      </button>
    </div>`;
  bindSize();
  const prevBtn = el.querySelector('[data-page="prev"]');
  const nextBtn = el.querySelector('[data-page="next"]');
  if (prevBtn) prevBtn.addEventListener("click", () => { if (page > 1) goTo(page - 1); });
  if (nextBtn) nextBtn.addEventListener("click", () => { if (page < totalPages) goTo(page + 1); });
}

/**
 * ══════════════════════════════════════════════════════════════════
 * Liste dynamique paginée (module Voyage).
 *
 * Rend renderDynamicTable() page par page tout en conservant :
 *  - la recherche sur le DATASET COMPLET (jamais la page courante) ;
 *  - le compteur = TOTAL des résultats (jamais le nombre de lignes
 *    affichées sur la page) ;
 *  - la pagination ← Page X / Y → (tous les dossiers accessibles) ;
 *  - l'export CSV/PDF sur le jeu complet filtré/trié.
 *
 * Idempotent : à chaque re-rendu (changement de période, actualisation),
 * on met simplement à jour `rows` et on re-rend — les écouteurs ne sont
 * liés qu'une seule fois (attributs data-pdt-bound).
 * ══════════════════════════════════════════════════════════════════
 */
const PaginatedDynamicTables = {};

/**
 * Texte recherchable COMPLET d'une ligne pour la recherche des tableaux
 * paginés : toutes les valeurs de la ligne, Y COMPRIS celles imbriquées dans
 * des objets/tableaux FormSolution (ex. dossier.carburation.demande.* du
 * module Carburation, wrappers {value}/{text}…), aplaties récursivement en
 * texte brut puis normalisées (accents supprimés, minuscules). Ainsi, taper
 * un élément présent dans N'IMPORTE QUELLE colonne — y compris une colonne
 * dont la valeur vient d'un champ imbriqué résolu à l'affichage — filtre
 * correctement le tableau, comme sur les lignes plates (Voyage…). Les lignes
 * sans imbrication produisent exactement le même texte qu'avant
 * (Object.values().join(" ")) : aucun changement de comportement pour les
 * autres modules. Lecture seule : aucune donnée n'est modifiée.
 */
function buildRowSearchText(row) {
  const parts = [];
  const walk = (v) => {
    if (v === undefined || v === null || v === "") return;
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (typeof v === "object") {
      Object.values(v).forEach(walk);
      return;
    }
    parts.push(String(v));
  };
  walk(row);
  return stripAccents(parts.join(" ")).toLowerCase();
}

/* ══════════════════════════════════════════════════════════════════
   RECHERCHE + TRI PAR COLONNE — TABLEAUX PRINCIPAUX UNIQUEMENT
   Convention appliquée UNIQUEMENT aux tableaux rendus par le moteur
   initPaginatedDynamicTable / renderDynamicTable : tableaux principaux
   des modules, modales KPI et Explorateur. Les tableaux IMBRIQUÉS
   (Voyage → Événements → Actions → Motifs, lignes de facture, motifs de
   caisse, matériels guérite…) sont construits par leurs propres
   fonctions (buildDetailTableHtml, buildActionsFullTableHtml…) qui ne
   passent PAS par ce moteur : ils ne reçoivent ni loupe, ni champ de
   recherche par colonne, ni tri, et restent strictement identiques.
   - Recherche : chaque colonne recherchable porte une petite LOUPE ;
     un clic ouvre UN champ compact SOUS cette colonne uniquement. Le
     champ filtre SA colonne sur le texte affiché ; plusieurs colonnes
     se combinent en ET et se cumulent avec la recherche globale. Fermer
     le champ conserve le filtre saisi ; l'effacer le supprime.
   - Correspondance : la valeur doit contenir la séquence exacte
     recherchée — mêmes caractères, même ordre, consécutifs (valeur
     normalisée .includes(recherche normalisée)) ; "gui" trouve
     GUINNESS mais PAS "G…U…I".
   - Tri : clic sur l'en-tête → croissant → décroissant → retour à
     l'ordre original (aucun tri automatique au chargement). La loupe ne
     déclenche jamais de tri.
   ══════════════════════════════════════════════════════════════════ */

/** Échappement d'une valeur dans un attribut HTML (clé de colonne, saisie). */
function pdtEscAttr(v) {
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Colonnes SANS loupe de recherche : boutons d'action uniquement
 * (Détails, Modifier, Supprimer, Actions, Ouvrir…). Rien n'est filtrable
 * dedans, aucune icône n'est donc ajoutée. */
const PDT_NON_SEARCHABLE_COLUMN_PATTERN = /^(actions?|details?|détails?|modifier|supprimer|ouvrir)$/i;

function isMainTableColumnSearchable(colKey) {
  return !PDT_NON_SEARCHABLE_COLUMN_PATTERN.test(String(colKey));
}

/** Sélecteur CSS sûr pour retrouver l'input de filtre d'une colonne. */
function pdtColSelector(colKey) {
  const k =
    typeof CSS !== "undefined" && CSS.escape ? CSS.escape(colKey) : colKey.replace(/(["\\])/g, "\\$1");
  return `input.pdt-col-filter[data-pdt-col="${k}"]`;
}

/** Texte AFFICHÉ d'une cellule — même résolution que renderDynamicTable
 * (fusion CLIENT, EMETTEUR/BENEFICIAIRE, valeurs imbriquées Carburation,
 * formatage dates/montants/"—"). La recherche par colonne porte donc sur
 * ce que l'utilisateur voit à l'écran. */
function getMainTableCellText(row, c, moduleKey) {
  if (c === "client_code_nom") {
    return moduleKey === "facturation_principale" || moduleKey === "facturation"
      ? String(formatFactureClientCell(row))
      : String(formatCommandeClientCell(row));
  }
  if (moduleKey === "caisse_principale" && c === "emetteur_beneficiaire") {
    return formatCaisseEmetteurBeneficiaireCell(row).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
  const raw = moduleKey === "carburation" ? resolveRavitaillementCellValue(row, c) : row[c];
  if (raw === undefined || raw === null || raw === "") return "—";
  if (typeof raw === "boolean") return raw ? "Oui" : "Non";
  if (typeof raw === "object") return String(extractObjectText(raw) || "—");
  const type = moduleKey === "carburation" && String(c).toLowerCase() === "name" ? "ref" : inferDynamicCellType(c);
  return String(formatDynamicCellValue(raw, type, c, moduleKey));
}

/** Valeur brute (non formatée) d'une cellule — base du tri. */
function getMainTableCellRawValue(row, c, moduleKey) {
  return moduleKey === "carburation" ? resolveRavitaillementCellValue(row, c) : row[c];
}

/** Analyse d'une date ISO (AAAA-MM-JJ…) ou JJ/MM/AAAA → timestamp (NaN si absente). */
function parseSortableDate(value) {
  if (value === undefined || value === null || value === "") return NaN;
  const s = String(value).trim();
  if (!s) return NaN;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
  const t = Date.parse(s);
  return Number.isNaN(t) ? NaN : t;
}

/** Type de tri effectif : number / date / text (type déclaré, puis déduit
 * des données réelles quand le type n'est pas explicite). */
function resolveColumnSortKind(sampleRows, getRawValue, declaredType) {
  const t = String(declaredType || "").toLowerCase();
  if (t === "money" || t === "litres" || t === "number" || t === "num") return "number";
  if (t === "date") return "date";
  const values = [];
  for (let i = 0; i < sampleRows.length && values.length < 60; i++) {
    const v = getRawValue(sampleRows[i]);
    if (v === undefined || v === null || v === "") continue;
    values.push(v);
  }
  if (!values.length) return "text";
  if (values.every((v) => isNumericData(v))) return "number";
  if (values.every((v) => !Number.isNaN(parseSortableDate(v)))) return "date";
  return "text";
}

/** Valeur de tri normalisée : number/date → nombre (NaN = vide),
 * text → chaîne normalisée (accents supprimés, minuscules). */
function toSortableValue(raw, kind) {
  if (kind === "number") {
    if (raw === undefined || raw === null || String(raw).trim() === "") return NaN;
    const n = parseAmount(raw);
    return n;
  }
  if (kind === "date") return parseSortableDate(raw);
  if (raw === undefined || raw === null) return "";
  const s = String(raw).trim();
  return s === "" ? "" : stripAccents(s).toLowerCase();
}

/** En-tête des tableaux principaux :
 *  1) ligne de labels triables (indicateurs ↕ / ↑ / ↓) + petite LOUPE par
 *     colonne recherchable — AUCUN champ visible au chargement ;
 *  2) ligne de champs de recherche générée UNIQUEMENT pour les colonnes
 *     ouvertes (clic sur la loupe). Fermer le champ ne supprime PAS le
 *     filtre saisi : la loupe porte un indicateur tant qu'un filtre est
 *     actif, et rouvrir restitue la valeur précédente.
 * numericSet = Set des colonnes numériques (mode dynamique) ; en mode
 * colonnes fixes on passe null : applyNumericHeaderAlignment conserve la
 * convention numérique via les attributs data-sort-key posés ici. */
function buildMainTableHeadHtml(columns, labelOf, numericSet, state) {
  const sort = state && state.sort;
  const headTr = `<tr>${columns
    .map((c) => {
      const numCls = numericSet && numericSet.has(c) ? " cell-num" : "";
      const active = sort && sort.key === c;
      const ind = !active ? "↕" : sort.dir === "asc" ? "↑" : "↓";
      const cls = `${numCls}${active ? (sort.dir === "asc" ? " pdt-sorted-asc" : " pdt-sorted-desc") : ""}`;
      let lens = "";
      if (isMainTableColumnSearchable(c)) {
        const filterActive = String((state.columnFilters && state.columnFilters[c]) || "").trim() !== "";
        const open = !!(state.openFilters && state.openFilters[c]);
        lens =
          `<button type="button" class="pdt-lens${filterActive ? " pdt-lens-active" : ""}${open ? " pdt-lens-open" : ""}"` +
          ` data-pdt-lens="${pdtEscAttr(c)}" title="Rechercher dans « ${labelOf(c)} »"` +
          ` aria-label="Rechercher dans la colonne ${pdtEscAttr(labelOf(c))}" aria-pressed="${open}">` +
          `<i class="bi bi-search" aria-hidden="true"></i></button>`;
      }
      return (
        `<th${cls.trim() ? ` class="${cls.trim()}"` : ""} data-sort-key="${pdtEscAttr(c)}"` +
        ` data-pdt-sort="${pdtEscAttr(c)}" title="Trier par « ${labelOf(c)} »">` +
        `${labelOf(c)}<span class="pdt-sort-ind" aria-hidden="true">${ind}</span>${lens}</th>`
      );
    })
    .join("")}</tr>`;
  // Ligne de champs : rendue SEULEMENT si au moins une colonne est ouverte —
  // le tableau reste compact et identique à l'affichage d'origine sinon.
  const openCols = columns.filter(
    (c) => isMainTableColumnSearchable(c) && state.openFilters && state.openFilters[c]
  );
  if (!openCols.length) return headTr;
  const filterTr = `<tr class="pdt-filter-row">${columns
    .map((c) => {
      if (!isMainTableColumnSearchable(c) || !state.openFilters[c]) return `<th></th>`;
      const val = (state.columnFilters && state.columnFilters[c]) || "";
      return (
        `<th class="pdt-filter-cell"><input type="search" class="pdt-col-filter"` +
        ` data-pdt-col="${pdtEscAttr(c)}" value="${pdtEscAttr(val)}" placeholder="Rech."` +
        ` autocomplete="off" aria-label="Filtrer la colonne ${pdtEscAttr(labelOf(c))}" /></th>`
      );
    })
    .join("")}</tr>`;
  return headTr + filterTr;
}

/** Lignes d'export de la page actuellement affichée (même découpage que le tableau). */
function pdtPageExportRows(reg) {
  const start = (reg.state.page - 1) * reg.pageSize;
  return reg.exportRows.slice(start, start + reg.pageSize);
}

function initPaginatedDynamicTable(config) {
  const {
    tbodyId,
    theadId,
    searchInputId,
    countId,
    paginationId,
    rows,
    moduleKey,
    detailOptions,
    pageSize = 100,
    csvBtnId,
    pdfBtnId,
    title = "Export",
    // Colonnes FIXES (mode renderTable) : colonnes exactes affichées à
    // l'écran et exportées (en-tête HTML statique conservé).
    columns,
    // Colonnes dynamiques contraintes (mode renderDynamicTable) : mêmes
    // colonnes sur toutes les pages, ex. getRavitaillementDisplayColumns().
    forcedColumns
  } = config;

  const reg = PaginatedDynamicTables[tbodyId] || (PaginatedDynamicTables[tbodyId] = {
    state: { search: "", page: 1, columnFilters: {}, openFilters: {}, sort: null },
    exportHeaders: [],
    exportRows: []
  });
  reg.rows = rows || [];
  reg.detailOptions = detailOptions;
  reg.moduleKey = moduleKey;
  reg.columns = columns || null;
  reg.forcedColumns = forcedColumns || null;
  reg.pageSize = ColumnManager.pageSize(pageSize); // choix 25/50/100 de l'utilisateur, sinon valeur du tableau
  reg.title = title;
  // Réinitialisation à chaque re-rendu (changement de période…) : même
  // convention que la recherche globale. Tri null = ordre original.
  reg.state.search = "";
  reg.state.page = 1;
  reg.state.columnFilters = {};
  reg.state.openFilters = {};
  reg.state.sort = null;

  const tbody = document.getElementById(tbodyId);
  const searchInput = searchInputId ? document.getElementById(searchInputId) : null;
  if (tbody && searchInput && !searchInput.dataset.pdtBound) {
    searchInput.dataset.pdtBound = "1";
    searchInput.addEventListener("input", () => {
      reg.state.search = searchInput.value.trim().toLowerCase();
      reg.state.page = 1;
      renderPage();
    });
  }

  // ── Recherche + tri par colonne (tableaux principaux uniquement).
  // L'en-tête est régénéré à chaque rendu mais l'élément <thead> persiste :
  // les écouteurs sont donc posés UNE fois, en délégation d'événements.
  const theadEl =
    (theadId ? document.getElementById(theadId) : null) ||
    (tbody && tbody.closest("table") ? tbody.closest("table").querySelector(":scope > thead") : null);
  if (theadEl && !theadEl.dataset.pdtColsBound) {
    theadEl.dataset.pdtColsBound = "1";
    let pdtDebounceTimer = null;
    theadEl.addEventListener("input", (e) => {
      const inp = e.target.closest ? e.target.closest("input.pdt-col-filter") : null;
      if (!inp || !inp.dataset.pdtCol) return;
      const colKey = inp.dataset.pdtCol;
      if (String(reg.state.columnFilters[colKey] || "") === inp.value) return;
      reg.state.columnFilters[colKey] = inp.value;
      reg._focusFilterCol = colKey; // restauration du focus après re-rendu
      reg.state.page = 1;
      clearTimeout(pdtDebounceTimer);
      // Anti-rebond léger : un seul re-rendu même en saisie rapide,
      // et UNIQUEMENT ce tableau est re-rendu.
      pdtDebounceTimer = setTimeout(renderPage, 180);
    });
    theadEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target && e.target.matches && e.target.matches("input.pdt-col-filter")) {
        e.preventDefault(); // aucun formulaire soumis depuis un champ de colonne
      }
    });
    theadEl.addEventListener("click", (e) => {
      // ── Loupe : ouvre/ferme le champ de recherche de CETTE colonne
      // uniquement. Ne déclenche JAMAIS le tri ; fermer ne supprime pas
      // le filtre saisi (la valeur reste dans state.columnFilters).
      const lens = e.target.closest ? e.target.closest("button.pdt-lens") : null;
      if (lens && lens.dataset.pdtLens) {
        const key = lens.dataset.pdtLens;
        reg.state.openFilters[key] = !reg.state.openFilters[key];
        reg._focusFilterCol = reg.state.openFilters[key] ? key : null; // focus à l'ouverture
        renderPage();
        return;
      }
      const thSort = e.target.closest ? e.target.closest("th[data-pdt-sort]") : null;
      if (!thSort || e.target.closest("input.pdt-col-filter")) return;
      const key = thSort.dataset.pdtSort;
      const cur = reg.state.sort;
      // Cycle : croissant → décroissant → retour à l'ordre original.
      reg.state.sort =
        !cur || cur.key !== key ? { key, dir: "asc" } : cur.dir === "asc" ? { key, dir: "desc" } : null;
      reg.state.page = 1;
      renderPage();
    });
  }

  const csvBtn = csvBtnId ? document.getElementById(csvBtnId) : null;
  if (csvBtn && !csvBtn.dataset.pdtBound) {
    csvBtn.dataset.pdtBound = "1";
    csvBtn.addEventListener("click", () => {
      if (!reg.exportRows.length) {
        notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
        return;
      }
      openCsvFieldsModal(reg.exportHeaders, reg.exportRows, reg.title, tbodyId, { pageRows: pdtPageExportRows(reg) });
    });
  }

  const pdfBtn = pdfBtnId ? document.getElementById(pdfBtnId) : null;
  if (pdfBtn && !pdfBtn.dataset.pdtBound) {
    pdfBtn.dataset.pdtBound = "1";
    pdfBtn.addEventListener("click", () => {
      if (!reg.exportRows.length) {
        notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
        return;
      }
      const periodLabel = typeof getPeriodLabel === "function" ? getPeriodLabel() : null;
      const filterParts = [];
      if (periodLabel) filterParts.push(`Période : ${periodLabel}`);
      filterParts.push(reg.state.search ? `Recherche : "${reg.state.search}"` : "Recherche : aucune");
      // Filtres PAR COLONNE actifs (recherche par colonne) : repris tels
      // quels dans le pied d'export pour refléter exactement le jeu exporté.
      const cfActive = Object.entries(reg.state.columnFilters || {}).filter(
        ([, v]) => String(v).trim() !== ""
      );
      if (cfActive.length) {
        filterParts.push(`Filtres colonnes : ${cfActive.map(([k, v]) => `${k}="${v}"`).join(", ")}`);
      }
      filterParts.push(`${reg.exportRows.length} ligne${reg.exportRows.length > 1 ? "s" : ""} exportée${reg.exportRows.length > 1 ? "s" : ""}`);
      openPdfFieldsModal(reg.exportHeaders, reg.exportRows, reg.title, filterParts.join("   •   "), tbodyId, { pageRows: pdtPageExportRows(reg) });
    });
  }

  function renderPage() {
    if (!tbody) return;
    const all = reg.rows;
    const q = reg.state.search;
    // Recherche sur le texte COMPLET de chaque ligne (valeurs imbriquées
    // aplaties, voir buildRowSearchText) ; la requête est également
    // normalisée (accents supprimés) pour rester tolérante dans les deux
    // sens — ex. "yaounde" comme "yaoundé" trouvent YAOUNDÉ.
    const needle = stripAccents(q).toLowerCase();
    let filtered = !q
      ? all.slice()
      : all.filter((r) => buildRowSearchText(r).includes(needle));

    // ── Recherche PAR COLONNE : chaque champ filtre SA colonne sur le
    // texte affiché. Plusieurs colonnes actives se combinent en ET et le
    // résultat est cumulé avec la recherche globale ci-dessus.
    const cfEntries = Object.entries(reg.state.columnFilters || {}).filter(
      ([, v]) => String(v).trim() !== ""
    );
    if (cfEntries.length && filtered.length) {
      const colNeedles = cfEntries.map(([k, v]) => [k, stripAccents(String(v)).trim().toLowerCase()]);
      filtered = filtered.filter((row) =>
        colNeedles.every(([colKey, nl]) =>
          stripAccents(getMainTableCellText(row, colKey, reg.moduleKey)).toLowerCase().includes(nl)
        )
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / reg.pageSize));
    if (reg.state.page > totalPages) reg.state.page = totalPages;
    if (reg.state.page < 1) reg.state.page = 1;

    // ── Tri par colonne sur le jeu filtré COMPLET (avant pagination).
    // Aucun tri automatique au chargement : sort null → ordre original.
    const st = reg.state.sort;
    if (st && st.key && total > 1) {
      const declaredType =
        reg.columns && Array.isArray(reg.columns)
          ? ((reg.columns.find((c) => c.key === st.key) || {}).type)
          : inferDynamicCellType(st.key);
      const isComputedCol =
        st.key === "client_code_nom" ||
        (reg.moduleKey === "caisse_principale" && st.key === "emetteur_beneficiaire");
      const getRawValue = (row) =>
        isComputedCol
          ? getMainTableCellText(row, st.key, reg.moduleKey)
          : getMainTableCellRawValue(row, st.key, reg.moduleKey);
      const kind = resolveColumnSortKind(filtered, getRawValue, declaredType || "");
      const dir = st.dir === "desc" ? -1 : 1;
      const cache = new Map();
      const sortValOf = (row) => {
        let v = cache.get(row);
        if (v === undefined) {
          v = toSortableValue(getRawValue(row), kind);
          cache.set(row, v);
          if (v === undefined) v = "";
        }
        return v;
      };
      filtered = filtered.sort((ra, rb) => {
        const a = sortValOf(ra);
        const b = sortValOf(rb);
        // Valeurs vides ("—" / non renseignées) toujours en DERNIER,
        // quel que soit le sens du tri.
        const aE = a === "" || (typeof a === "number" && Number.isNaN(a));
        const bE = b === "" || (typeof b === "number" && Number.isNaN(b));
        if (aE || bE) return aE && bE ? 0 : aE ? 1 : -1;
        if (kind === "text")
          return dir * String(a).localeCompare(String(b), "fr", { numeric: true, sensitivity: "base" });
        return dir * (a - b);
      });
    }
    const pageRows = filtered.slice((reg.state.page - 1) * reg.pageSize, reg.state.page * reg.pageSize);
    // État vide : "Aucun résultat trouvé" quand les filtres/recherches
    // éliminent toutes les lignes ; message historique conservé si le jeu
    // de données lui-même est vide.
    const emptyMessage =
      total === 0 ? (all.length ? "Aucun résultat trouvé" : undefined) : undefined;

    if (reg.columns) {
      // Colonnes fixes (renderTable) : en-tête reconstruit avec la ligne de
      // labels triables + la ligne de recherche — depuis l'élément <thead>
      // identifié par theadId, sinon le <thead> statique du tableau HTML.
      const th = theadEl;
      if (th) {
        th.innerHTML = reg.columns.length
          ? buildMainTableHeadHtml(
              reg.columns.map((c) => c.key),
              (c) => {
                const def = reg.columns.find((x) => x.key === c);
                return def.label || FIELD_LABELS[c] || humanizeFieldKey(c);
              },
              null,
              reg.state
            )
          : "<tr><th>—</th></tr>";
      }
      // Convention numérique : l'alignement des en-têtes est calculé sur le
      // jeu complet filtré (filtered), pas seulement la page courante.
      renderTable(tbodyId, pageRows, reg.columns, { headerRows: filtered, emptyMessage });
    } else {
      // RÈGLE FONDAMENTALE : les filtres filtrent les LIGNES, jamais les
      // colonnes. Les colonnes dynamiques sont donc calculées depuis le jeu
      // COMPLET (all), comme pour l'export — JAMAIS depuis les lignes de la
      // page filtrée : à 0 résultat, l'en-tête (labels, loupes, champs ouverts,
      // indicateur de tri) reste strictement identique.
      const columnsForRender = moveLastUpdateToEnd(reg.forcedColumns || collectDynamicColumns(all, reg.moduleKey));
      renderDynamicTable(theadId, tbodyId, pageRows, reg.moduleKey, columnsForRender, reg.detailOptions, filtered, reg.state, emptyMessage);
    }
    updateSearchCount(countId, total);
    renderPaginationNav(paginationId, reg.state.page, totalPages, total, (p) => {
      reg.state.page = p;
      renderPage();
    }, {
      value: reg.pageSize,
      onChange: (n) => {
        ColumnManager.setPageSize(n);
        reg.pageSize = n;
        reg.state.page = 1;
        renderPage();
      }
    });

    // Restauration du focus + curseur dans le champ de colonne en cours de
    // saisie (l'en-tête vient d'être régénéré).
    if (reg._focusFilterCol && theadEl) {
      const inp = theadEl.querySelector(pdtColSelector(reg._focusFilterCol));
      if (inp) {
        inp.focus();
        try {
          inp.setSelectionRange(inp.value.length, inp.value.length);
        } catch (_) {
          /* type=search sans setSelectionRange */
        }
      }
      reg._focusFilterCol = null;
    }


    // Export CSV/PDF sur le jeu COMPLET filtré (jamais la page courante).
    let cols;
    if (reg.columns) {
      cols = reg.columns;
      reg.exportHeaders = cols.map(
        (c) => c.label || FIELD_LABELS[c.key] || humanizeFieldKey(c.key)
      );
      reg.exportRows = filtered.map((r) =>
        cols.map((c) => formatFixedCellValue(r[c.key], c.type))
      );
    } else {
      cols = moveLastUpdateToEnd(reg.forcedColumns || collectDynamicColumns(all, reg.moduleKey));
      reg.exportHeaders = cols.map((c) => getColumnHeaderLabel(reg.moduleKey, c));
      reg.exportRows = filtered.map((r) =>
        cols.map((c) => {
          const type = inferDynamicCellType(c);
          // Colonne calculée "CLIENT" (fusion CODE + CLIENT, tableaux
          // Commande, Voyage et Facturation) : même valeur qu'à l'affichage —
          // sinon r["client_code_nom"] n'existe pas dans la donnée et
          // exporterait "—".
          if (c === "client_code_nom") {
            return reg.moduleKey === "facturation_principale" || reg.moduleKey === "facturation"
              ? formatFactureClientCell(r)
              : formatCommandeClientCell(r);
          }
          // Carburation : valeurs éventuellement imbriquées
          // (carburation.demande.*) — même résolution qu'à l'affichage.
          const value =
            reg.moduleKey === "carburation" ? resolveRavitaillementCellValue(r, c) : r[c];
          return formatDynamicCellValue(value, type, c, reg.moduleKey);
        })
      );
    }
  }

  renderPage();
}

/**
 * ══════════════════════════════════════════════════════════════════
 * TABLEAUX DES 6 APPLICATIONS — Commandes, Voyages, Caisse, Carburation,
 * Facturation, Guérite.
 *
 * Reprend le comportement de dashboardv22.html (fonction renderModuleTable) :
 * les colonnes ne sont plus figées dans le HTML mais déduites dynamiquement
 * de l'ensemble des dossiers FormSolution reçus (union des clés de tous
 * les enregistrements, clés internes "_module"/"_source" exclues). Ainsi
 * TOUTES les informations disponibles d'un dossier sont affichées, sans
 * limite de colonnes.
 *
 * Le défilement horizontal (une seule ligne d'en-tête + scrollbar visible
 * dès que les colonnes dépassent la largeur du panel) est assuré par
 * .data-table-wrap (overflow-x: auto) + .data-table td/th en
 * white-space: nowrap — voir components.css — exactement le même principe
 * que .table-wrap dans dashboardv22.html.
 * ══════════════════════════════════════════════════════════════════
 */

/** Libellés FR pour les clés techniques les plus courantes ; toute clé
 * absente de cette table s'affiche sous une version "humanisée" de son nom
 * brut (comportement identique à dashboardv22.html qui utilise le nom de
 * la clé quand fieldLabelMap ne la connaît pas). */
const FIELD_LABELS = {
  reference: "Référence",
  numero_commande: "N° commande",
  numero_facture: "N° facture",
  numero_voyage: "N° voyage",
  client: "Client",
  client_nom: "Client",
  montant: "Montant",
  montant_ht: "Montant HT",
  montant_ttc: "Montant TTC",
  montant_voyage: "Montant voyage",
  statut: "Statut",
  statutFacture: "Statut",
  lastUpdate: "Dernière mise à jour",
  date_commande: "Date commande",
  date_depart: "Date départ",
  date_depart_effectif: "Départ effectif",
  date_retour_effectif: "Retour effectif",
  date_sortie: "Date sortie",
  heure_sortie: "Heure sortie",
  dateOperation: "Date opération",
  vehicule_immatriculation: "Véhicule",
  immatriculation_tracteur: "Immatriculation tracteur",
  chauffeur_nom: "Chauffeur",
  chauffeur_matricule: "Matricule chauffeur",
  carburant: "Carburant (L)",
  quantite: "Quantité",
  type: "Type",
  libelle: "Libellé",
  designation: "Désignation",
  unite: "Unité",
  description: "Description",
  motif: "Motif",
  motif_description: "Motif",
  commercial_observations: "Observations",
  commercial_observation: "Observations",
  beneficiaire: "Bénéficiaire Nom",
  emetteur: "Débiteur Nom",
  emetteur_nom: "Débiteur Nom",
  debiteur_nom: "Débiteur Nom",
  beneficiaire_nom: "Bénéficiaire Nom",
  demandeur: "Demandeur",
  decision_sortie: "Décision sortie",
  uuid: "UUID",

  /* ───────── Master / Detail Facturation ─────────
   * Libellés des colonnes citées explicitement dans la demande (tableau
   * principal des factures + tableau des lignes de facture). Les autres
   * champs présents dans les données continuent d'être humanisés
   * automatiquement (humanizeFieldKey) — aucune colonne n'est masquée. */
  numero_facture: "N° Facture",
  statutFacture: "Statut Paiement",
  statutpaiement: "Statut Paiement",
  statut_paiement: "Statut Paiement",
  statutDossier: "Statut Dossier",
  statut_dossier: "Statut Dossier",
  decision: "Statut du dossier",
  Decision: "Statut du dossier",
  immatriculation_vehicule: "Immatriculation Véhicule",
  immatriculation: "Immatriculation",
  intitule: "Intitulé",
  reference_source: "Référence source",
  numero_commande: "N° Commande",
  prix_unitaire: "Prix unitaire",
  date_chargement: "Date chargement",
  lieu_chargement: "Lieu chargement",
  date_livraison: "Date livraison",
  lieu_livraison: "Lieu livraison",
  quantite: "Quantité"
};

/** Version "humanisée" d'une clé technique (snake_case / camelCase → mots). */
function humanizeFieldKey(key) {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const spaced = String(key)
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

/**
 * Colonnes techniques à ne jamais afficher dans les tableaux génériques
 * des 6 applications (Commandes, Voyages, Caisse, Carburation,
 * Facturation, Guérite) : Application, UUID, Workflow Status.
 * Ajout : champs techniques de préparation des voyages — Briefings,
 * Evenements, Evenements Preparation — qui exposent directement des
 * objets/tableaux JSON FormSolution (ex. Actions/Motifs bruts) jamais
 * destinés à l'affichage utilisateur. Ces données restent lues telles
 * quelles en arrière-plan (Master/Detail "Voyages à facturer", voir
 * getActionsDecargFacturables() dans apps.js, et les exports) : seule la
 * colonne visible à l'écran/à l'export disparaît, aucune donnée n'est
 * supprimée ni modifiée.
 */
const DYNAMIC_COLUMNS_EXCLUDED = new Set([
  "application",
  "uuid",
  "workflowstatus",
  "facturelignes",
  "briefings",
  "briefing",
  "evenements",
  "evenement",
  "evenements_preparation",
  "evenementspreparation"
]);

/**
 * Colonnes supplémentaires exclues UNIQUEMENT du tableau Ravitaillement
 * (module "carburation") : Cuves / Pompes, remplacées par la colonne
 * "Statut" (voir renderCarburation() dans apps.js). N'affecte aucun des
 * 5 autres tableaux applicatifs (Commandes, Voyages, Caisse, Facturation,
 * Guérite), qui continuent d'afficher toutes leurs colonnes.
 */
const CARBURATION_COLUMNS_EXCLUDED = new Set(["cuves", "pompes"]);

/**
 * Colonnes contractuelles du tableau Carburation, dans l'ordre UI demandé :
 *   1. Statut                          (racine "statut")
 *   2. Véhicule                        (racine "Immatriculation" — PAS
 *                                      carburation.Demande.vehicule)
 *   3. NUMERO CARBURATION              (racine "name", renommée)
 *   4. Volume carburant (L)            (colonne "carburation")
 *   5. Date / 6. Lieu                  (carburation.Demande.*, clés
 *      7. Chauffeur / 8. Demandeur      virtuelles "demande_*" résolues par
 *                                      resolveRavitaillementCellValue)
 * puis TOUTES les autres colonnes réellement présentes dans les dossiers,
 * dans leur ordre de découverte (aucune colonne existante supprimée ni
 * réordonnée entre elles), suivies des colonnes virtuelles Demande déjà
 * affichées auparavant (Motif, N° voyage → REFERENCE). Sont exclues des
 * extras : champs techniques globaux, Cuves/Pompes, l'Immatriculation brute
 * (déjà affichée en position 2, casse tolérée via la résolution ci-dessous)
 * et les colonnes dont la valeur est systématiquement un objet/tableau JSON
 * brut. Les clés sont résolues de façon insensible à la casse ; une colonne
 * absente des données n'est jamais inventée à la place d'une prioritaire
 * (comportement KPI inclus).
 */
function getRavitaillementDisplayColumns(rows) {
  const desired = [
    "statut",
    "immatriculation",
    "name",
    "carburation",
    "demande_date",
    "demande_lieu",
    "demande_chauffeur",
    "demande_demandeur"
  ];
  const keys = new Map();
  const order = [];
  (rows || []).forEach((row) => Object.keys(row || {}).forEach((key) => {
    if (key.startsWith("_")) return;
    if (!keys.has(key.toLowerCase())) {
      keys.set(key.toLowerCase(), key);
      order.push(key.toLowerCase());
    }
  }));
  const resolved = desired.map((key) => keys.get(key.toLowerCase()) || key);
  const desiredSet = new Set(resolved.map((k) => k.toLowerCase()));
  const extras = [];
  order.forEach((lower) => {
    if (desiredSet.has(lower)) return;
    if (lower === "immatriculation") return;
    if (DYNAMIC_COLUMNS_EXCLUDED.has(lower)) return;
    if (CARBURATION_COLUMNS_EXCLUDED.has(lower)) return;
    extras.push(keys.get(lower));
  });
  // Colonnes virtuelles Demande déjà affichées avant cette modification et
  // absentes du bloc prioritaire : conservées après les autres colonnes,
  // leur ordre relatif initial (Motif puis N° voyage → REFERENCE) est gardé.
  const virtualExtras = ["demande_motif", "demande_numero_voyage"];
  return resolved
    .concat(filterOutVoyageTechnicalColumns(extras, rows))
    .concat(virtualExtras);
}

/**
 * Réordonne une liste de clés selon une liste ordonnée de "matchers"
 * (clé normalisée → booléen). Chaque matcher, dans l'ordre, cherche la
 * première clé restante qui lui correspond et la place en tête du
 * résultat ; les clés non concernées par un matcher gardent leur ordre
 * relatif d'origine et sont ajoutées à la suite. Aucune clé n'est jamais
 * ajoutée ni supprimée : seul l'ordre d'affichage change, et une colonne
 * absente des données reste simplement absente (aucun matcher ne "invente"
 * de colonne).
 */
function orderColumnsByPriority(cols, matchers) {
  const remaining = cols.slice();
  const ordered = [];
  matchers.forEach((matchFn) => {
    const idx = remaining.findIndex((k) => matchFn(stripAccents(k).toLowerCase()));
    if (idx >= 0) ordered.push(remaining.splice(idx, 1)[0]);
  });
  return ordered.concat(remaining);
}

/**
 * Nouvel ordre du tableau PRINCIPAL des factures : STATUT (ancien "Statut
 * Paiement", renommé — voir FACTURATION_COLUMN_LABELS), N° Facture,
 * Immatriculation Véhicule, CLIENT (fusion CODE + CLIENT, voir
 * replaceFactureClientColumns), Intitulé, Montant TTC, puis toutes les
 * autres colonnes existantes dans leur ordre actuel. La colonne "Statut du
 * dossier" est retirée de la priorité ET de l'affichage (voir branche
 * ci-dessous). Appliqué au tableau principal (moduleKey
 * "facturation_principale") ET aux tableaux KPI/Explorer renvoyant les
 * mêmes factures (moduleKey "facturation") ; le tableau des facturelignes
 * reste entièrement dynamique.
 */
const FACTURATION_PRINCIPALE_COLUMN_PRIORITY = [
  (k) => isStatutPaiementKey(k),
  (k) => k.includes("numero_facture") || (k.includes("numero") && k.includes("facture")),
  (k) => k.includes("immatriculation"),
  (k) => k === "client_code_nom",
  (k) => k.includes("intitule") || k.includes("libelle"),
  (k) => k.includes("montant_ttc") || (k.includes("montant") && k.includes("ttc"))
];

/** Libellés d'en-tête des tableaux de factures ("facturation_principale" et
 * "facturation") : "Statut de paiement" affiché "STATUT", intitulé de la
 * colonne calculée issue de la fusion CODE + CLIENT et "Immatriculation
 * Véhicule" affichée "IMMATRICULATION" (renommage visuel uniquement, la
 * donnée et la position de la colonne sont inchangées). Recherche par clé
 * normalisée (accents/casse/ponctuation ignorés). Ne touche à aucune autre
 * table. */
const FACTURATION_COLUMN_LABELS = {
  clientcodenom: "CLIENT",
  statutfacture: "STATUT",
  statutpaiement: "STATUT",
  statutdepaiement: "STATUT",
  immatriculationvehicule: "IMMATRICULATION"
};

/** Teste si une clé (déjà normalisée via stripAccents().toLowerCase()) désigne
 * un champ "Statut de paiement", utilisé pour détecter les doublons (voir
 * suppression de la 2e colonne "Statut de paiement" ci-dessous). */
function isStatutPaiementKey(k) {
  return k.includes("statutfacture") || (k.includes("statut") && k.includes("paiement"));
}

/** Teste si une clé normalisée désigne le champ CODE client / le champ NOM
 * client d'une facture : dans les données FormSolution le code s'appelle
 * simplement "Code" (ex. "KLC") et le nom "Client". Mêmes motifs que les
 * matchers historiques du tableau principal ("code" hors code postal /
 * "client"). */
function isFactureClientCodeKey(nk) {
  return nk.includes("code") && !nk.includes("postal");
}
function isFactureClientNameKey(nk) {
  return !nk.includes("code") && nk.includes("client");
}

/**
 * Remplace la paire [CODE, CLIENT] des factures par une SEULE colonne
 * calculée `client_code_nom`. La colonne fusionnée occupe LA POSITION
 * ACTUELLE de la colonne CLIENT (repli : celle de CODE si seule elle
 * existe). Si une seule des deux existe, la fusion a quand même lieu ; si
 * aucune n'existe, la liste est retournée telle quelle (aucune colonne
 * n'est inventée, toujours dynamique). Fusion à l'AFFICHAGE uniquement :
 * les données FormSolution ne sont jamais modifiées et restent disponibles
 * pour la recherche, les filtres et les exports.
 */
function replaceFactureClientColumns(cols) {
  const norm = cols.map(normalizeCommandeKey);
  const codeIdx = norm.findIndex(isFactureClientCodeKey);
  const nameIdx = norm.findIndex((nk, i) => i !== codeIdx && isFactureClientNameKey(nk));
  if (codeIdx < 0 && nameIdx < 0) return cols;
  const insertAt = nameIdx >= 0 ? nameIdx : codeIdx;
  const remaining = cols.filter((k, i) => i !== codeIdx && i !== nameIdx);
  // Reprojection de la position d'insertion après retrait des 2 colonnes.
  const shift = [codeIdx, nameIdx].filter((i) => i >= 0 && i < insertAt).length;
  const target = Math.max(0, Math.min(insertAt - shift, remaining.length));
  return [...remaining.slice(0, target), "client_code_nom", ...remaining.slice(target)];
}

/**
 * Valeur affichée de la colonne calculée "CLIENT" des tableaux de factures :
 * fusion à l'affichage uniquement (aucune donnée FormSolution modifiée).
 * Format demandé "CODE / NOM CLIENT" :
 *   - les deux existants → "KLC / KEDA CAMEROON CERAMICS LIMITED" ;
 *   - code seul → le code ; nom seul → le nom ;
 *   - aucun des deux → "—" (jamais undefined/null).
 * La lecture passe par la clé réelle résolue sur la ligne afin de tolérer
 * toutes les orthographes des champs dans les données.
 */
function formatFactureClientCell(row) {
  const codeKey = resolveCommandeClientRowKey(row, [], isFactureClientCodeKey);
  const nomKey = resolveCommandeClientRowKey(row, [], isFactureClientNameKey);
  const code = codeKey ? pickFirstRowValue(row, [codeKey]) : "";
  const nom = nomKey ? pickFirstRowValue(row, [nomKey]) : "";
  if (code && nom) return `${code} / ${nom}`;
  return code || nom || "—";
}

/**
 * Ordre logique du tableau des lignes de facture (facturelignes) demandé :
 * Immatriculation, N° Bordereau de livraison, Références colis,
 * N° Commande, Description, Quantité, Prix unitaire, Montant TTC Ligne,
 * Date de chargement, Lieu de chargement, Date de livraison, Lieu de
 * livraison — puis tous les autres champs présents, automatiquement,
 * dans leur ordre d'apparition. Reste 100% dynamique : un champ absent
 * n'est jamais affiché, un champ ajouté demain par FormSolution apparaît
 * automatiquement à la suite. Les colonnes Code client / Client / Facturée
 * / N° Facture sont retirées de ce tableau (voir isFacturelignesExcludedKey
 * ci-dessous), donc plus aucun matcher "client" ni "numero_facture" ici.
 */
const FACTURELIGNES_COLUMN_PRIORITY = [
  (k) => k.includes("immatriculation"),
  (k) => k.includes("bordereau"),
  (k) => k.includes("reference"),
  (k) => k.includes("numero_commande") || (k.includes("numero") && k.includes("commande")),
  (k) => k.includes("description"),
  (k) => k.includes("quantite"),
  (k) => k.includes("prix_unitaire") || (k.includes("prix") && k.includes("unit")),
  (k) => k.includes("montant_ttc") || (k.includes("montant") && k.includes("ttc")),
  (k) => k.includes("date_chargement") || (k.includes("date") && k.includes("chargement")),
  (k) => k.includes("lieu_chargement") || (k.includes("lieu") && k.includes("chargement")),
  (k) => k.includes("date_livraison") || (k.includes("date") && k.includes("livraison")),
  (k) => k.includes("lieu_livraison") || (k.includes("lieu") && k.includes("livraison"))
];

/**
 * Colonnes exclues UNIQUEMENT du tableau des Commandes : Lieu chargement
 * precision (champ de précision de la zone de chargement, technique).
 * N'affecte ni la donnée FormSolution (toujours récupérée et lue en
 * arrière-plan dans Store.data) ni les 5 autres tableaux applicatifs.
 */
const COMMANDE_COLUMNS_EXCLUDED = new Set(["lieu_chargement_precision"]);

/**
 * Colonnes retirées UNIQUEMENT de la Liste des voyages et des modales KPI
 * voyage (moduleKey "voyage_principale") : champs techniques ou redondants.
 * Ne touche ni à la donnée FormSolution (toujours lue telle quelle en
 * arrière-plan) ni aux autres tableaux (Explorateur, drilldown des charges
 * "voyage_charges"…), qui continuent d'afficher leurs colonnes.
 */
const VOYAGE_LISTE_COLUMNS_EXCLUDED = new Set([
  "vehicule_identifiant",
  "remorque_identifiant",
  "heure_livraison_effective",
  "date_livraison_effective",
  "precision_chargement",
  "observations_validateur",
  "validateur_nom",
  "decision_validateur",
  "observations_respologique",
  "respologique_nom",
  "decision_respologique",
  "qhsse_nom"
]);

/**
 * Ordre PREFERENTIEL des 12 premières colonnes du module VOYAGE (Liste des
 * voyages, modales KPI renvoyant des voyages et Explorateur filtré sur
 * Voyage) : Statut, N° Voyage, Véhicule, Chauffeur, Date départ, Lieu départ,
 * CLIENT (fusion CODE CLIENT + CLIENT à l'affichage uniquement), Date
 * livraison, Lieu livraison, Prix unitaire, Quantité, Montant voyage — puis
 * TOUTES les autres colonnes existantes dans leur ordre actuel
 * (orderColumnsByPriority ajoute les colonnes non listées en fin, ordre de
 * découverte conservé ; aucune colonne n'est supprimée ni inventée : un
 * matcher sans correspondance ne fait simplement rien).
 *
 * Tolérance orthographique (clés normalisées stripAccents + minuscules) :
 *   - Véhicule : "vehicule_immatriculation", repli "immatriculation_tracteur"
 *     ("remorque_immatriculation" n'est PAS capturée, elle reste en queue) ;
 *   - Chauffeur : uniquement "*chauffeur*nom*" (matricule / frais mission
 *     exclus du matcher et conservés dans les autres colonnes) ;
 *   - Date départ : "date_depart" JAMAIS "date_depart_effectif" (le départ
 *     effectif reste dans les autres colonnes, son ordre actuel conservé) ;
 *   - Lieu départ / Date livraison : variantes "lieu_chargement" et champs
 *     "*_effective"/"*_precision" exclus des matchers.
 */
const VOYAGE_LISTE_COLUMN_PRIORITY = [
  (k) => k === "statut",
  (k) => k.includes("numero") && k.includes("voyage"),
  (k) => (k.includes("vehicule") && k.includes("immat")) || k.includes("tracteur"),
  (k) => k.includes("chauffeur") && k.includes("nom"),
  (k) =>
    k === "date_depart" ||
    (k.includes("date") && k.includes("depart") && !k.includes("effectif")),
  (k) =>
    k === "lieu_depart" ||
    (k.includes("lieu") &&
      k.includes("depart") &&
      !k.includes("effectif")) ||
    (k.includes("lieu") &&
      k.includes("chargement") &&
      !k.includes("precision")),
  /* CLIENT juste après Lieu chargement et avant Date livraison (ordre
     demandé : … → DATE DÉPART → LIEU CHARGEMENT → CLIENT → DATE LIVRAISON
     → LIEU LIVRAISON → …). */
  (k) => k === "client_code_nom",
  (k) =>
    k === "date_livraison" ||
    (k.includes("date") &&
      k.includes("livraison") &&
      !k.includes("effective")),
  (k) => k === "lieu_livraison" || k.includes("lieu_livraison"),
  (k) => k.includes("prix") && k.includes("unit"),
  (k) => k.includes("quantite"),
  (k) => k.includes("montant") && k.includes("voyage")
];

/** Bloc Chauffeur/Assistant de la Liste des voyages, dans l'ordre demandé :
 * il est placé immédiatement après la colonne Remorque immatriculation. */
const VOYAGE_LISTE_CHAUFFEUR_ASSISTANT_BLOCK = [
  "chauffeur_nom",
  "chauffeur_matricule",
  "chauffeur_frais_mission",
  "assistant_nom",
  "assistant_matricule",
  "assistant_frais_mission"
];

/**
 * Colonnes retirées UNIQUEMENT du tableau PRINCIPAL "Opérations de caisse"
 * (moduleKey "caisse_principale") : `infos_motifs` est un champ technique
 * (tableau JSON) qui doit disparaître du tableau pour être affiché dans le
 * détail Master/Detail (MOTIFS) au clic. N'affecte ni les modales KPI Caisse
 * ni l'Explorateur (moduleKey "caisse" inchangé).
 */
const CAISSE_PRINCIPALE_COLUMNS_EXCLUDED = new Set(["infos_motifs"]);

/**
 * Variantes de clés du DÉBITEUR / ÉMETTEUR et du BÉNÉFICIAIRE possibles dans
 * les dossiers Caisse FormSolution (le nom de la clé varie selon la vue). La
 * fusion "EMETTEUR/BENEFICIAIRE" doit rester robuste à toutes ces variantes.
 */
const CAISSE_DEBTOR_KEYS = ["debiteur_nom", "emetteur_nom", "emetteur"];
const CAISSE_BENEFICIARY_KEYS = ["beneficiaire_nom", "beneficiaire"];

/**
 * Libellés d'en-tête du tableau PRINCIPAL "Opérations de caisse"
 * (moduleKey "caisse_principale") : renommage de "Référence" en
 * "Numéro de l'opération" et intitulé de la colonne calculée issue de la
 * fusion Débiteur + Bénéficiaire. Ne touche à aucune autre table.
 */
const CAISSE_PRINCIPALE_COLUMN_LABELS = {
  reference: "Numéro de l'opération",
  emetteur_beneficiaire: "EMETTEUR/BENEFICIAIRE"
};

/**
 * Tableaux Caisse (moduleKeys "caisse_principale" ET "caisse" — tableau
 * principal, modales KPI et Explorateur filtré sur Caisse) :
 *   - la colonne technique "STATUS" est retirée de l'affichage ;
 *   - la colonne métier "Statut" devient la PREMIÈRE colonne.
 * Comparaisons normalisées (accents, casse et ponctuation ignorés). Aucune
 * donnée FormSolution n'est modifiée : le champ reste disponible en
 * arrière-plan pour la recherche, les filtres et les traitements internes.
 */
function isCaisseStatusColumnKey(k) {
  return stripAccents(k).toLowerCase() === "status";
}

function moveCaisseStatutFirst(cols) {
  const idx = cols.findIndex((k) => stripAccents(k).toLowerCase() === "statut");
  if (idx <= 0) return cols;
  const [statut] = cols.splice(idx, 1);
  cols.unshift(statut);
  return cols;
}

/** Intitulés des colonnes du tableau Carburation (moduleKey "carburation") :
 * "name" → "NUMERO CARBURATION" (affichage bleu, voir renderDynamicTable),
 * racine "Immatriculation" → "Véhicule", "demande_chauffeur" → "Chauffeur"
 * et renommage de l'ancien "Numéro voyage" en "REFERENCE" (valeur inchangée).
 * La recherche d'intitulé est insensible à la casse de la clé réelle
 * ("Immatriculation", "immatriculation"…). Ne touche à aucune autre table. */
const CARBURATION_COLUMN_LABELS = {
  carburation: "VOLUME(L)",
  demande_motif: "Motif",
  demande_date: "Date",
  demande_demandeur: "Demandeur",
  demande_lieu: "Lieu",
  demande_chauffeur: "Chauffeur",
  demande_numero_voyage: "REFERENCE",
  immatriculation: "Véhicule",
  name: "NUMERO CARBURATION"
};

/** Première valeur non vide d'une liste de clés candidates (gère les
 * variantes de clés FormSolution et ignore null/undefined/vide). */
function pickFirstRowValue(row, keys) {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

/**
 * Remplace la paire [Débiteur, Bénéficiaire] (toutes variantes de clés
 * possibles) par une SEULE colonne calculée `emetteur_beneficiaire`, insérée
 * à la position de la première des deux colonnes d'origine. Si une seule des
 * deux existe, la fusion a quand même lieu ; si aucune n'existe, la liste est
 * retournée telle quelle (aucune colonne n'est inventée, toujours dynamique).
 */
function replaceCaisseDebtorBeneficiaryColumns(cols) {
  const lower = cols.map((k) => k.toLowerCase());
  const debtorIdx = lower.findIndex((k) => CAISSE_DEBTOR_KEYS.includes(k));
  const beneficiaryIdx = lower.findIndex((k) => CAISSE_BENEFICIARY_KEYS.includes(k));
  if (debtorIdx < 0 && beneficiaryIdx < 0) return cols;
  const insertAt = debtorIdx >= 0 && beneficiaryIdx >= 0 ? Math.min(debtorIdx, beneficiaryIdx) : Math.max(debtorIdx, beneficiaryIdx);
  return [
    ...cols.slice(0, insertAt),
    "emetteur_beneficiaire",
    ...cols.slice(insertAt).filter(
      (k) => !CAISSE_DEBTOR_KEYS.includes(k.toLowerCase()) && !CAISSE_BENEFICIARY_KEYS.includes(k.toLowerCase())
    )
  ];
}

/**
 * Valeur affichée de la colonne calculée "EMETTEUR/BENEFICIAIRE" : fusion à
 * l'affichage uniquement (aucune donnée FormSolution modifiée). Format :
 *   - débiteur seul → son nom ;
 *   - bénéficiaire seul → son nom ;
 *   - aucun des deux → "—" ;
 *   - les deux → "DEBTOR" puis "→ BENEFICIARY" (format demandé, compact).
 */
function formatCaisseEmetteurBeneficiaireCell(row) {
  const debtor = pickFirstRowValue(row, CAISSE_DEBTOR_KEYS);
  const beneficiary = pickFirstRowValue(row, CAISSE_BENEFICIARY_KEYS);
  if (debtor && beneficiary) return `${debtor}<br><span class="eb-sep">→</span> ${beneficiary}`;
  return debtor || beneficiary || "—";
}

/* ───────── Tableau du module Commande (commande + commande_principale) ─────────
 * Même présentation PARTOUT où des commandes sont affichées : tableau
 * principal (renderCommande, moduleKey "commande_principale"), modales KPI
 * (drilldowns, moduleKey "commande") et Rapport/Explorateur filtré sur
 * Commande (moduleKey "commande"). Les 8 premières colonnes sont imposées,
 * la paire [CLIENT CODE, CLIENT] est fusionnée en une seule colonne
 * "CLIENT" — à l'affichage uniquement, aucune donnée FormSolution modifiée. */

/**
 * Clés du CODE CLIENT et du NOM CLIENT dans les dossiers Commande
 * FormSolution — noms réels confirmés : "CLIENT CODE" et "CLIENT". La
 * comparaison se fait sur la clé normalisée (accents, casse et ponctuation
 * ignorés) : "CLIENT CODE", "Client Code", "client_code"… sont équivalents.
 */
const COMMANDE_CLIENT_CODE_KEYS = ["clientcode", "code_client", "codeclient"];
const COMMANDE_CLIENT_NAME_KEYS = ["client", "clientnom", "nomclient"];

/** Normalisation d'une clé de colonne : accents supprimés, minuscules,
 * non-alphanumériques ignorés ("CLIENT CODE" → "clientcode"). */
function normalizeCommandeKey(k) {
  return stripAccents(String(k)).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Teste si une clé normalisée désigne le champ CODE CLIENT / le champ
 * CLIENT (nom). Le repli par motif couvre toute variante future. */
function isCommandeClientCodeKey(nk) {
  return nk.includes("code") && nk.includes("client");
}
function isCommandeClientNameKey(nk) {
  return !nk.includes("code") && nk.includes("client");
}

/**
 * Résout la clé RÉELLE d'une ligne pour un champ client : d'abord
 * correspondance exacte sur les candidats normalisés, puis repli par motif.
 * Retourne la clé d'origine trouvée (lecture de valeur garantie même si la
 * casse/l'orthographe réelle diffère), sinon undefined.
 */
function resolveCommandeClientRowKey(row, candidates, patternFn) {
  const keys = Object.keys(row || {});
  const wanted = candidates.map(normalizeCommandeKey);
  const exact = keys.find((k) => wanted.includes(normalizeCommandeKey(k)));
  if (exact) return exact;
  return patternFn ? keys.find((k) => patternFn(normalizeCommandeKey(k))) : undefined;
}

/**
 * Ordre PREFERENTIEL des 8 premières colonnes du tableau des Commandes :
 * Statut, N° Commande, Date commande, CLIENT (fusion CLIENT CODE + CLIENT à
 * l'affichage uniquement), Description commande, Date livraison, Montant,
 * Nombre voyage — puis TOUTES les autres colonnes existantes dans leur ordre
 * actuel (orderColumnsByPriority ajoute les colonnes non listées en fin,
 * ordre de découverte conservé ; aucune colonne n'est supprimée ni inventée :
 * un matcher sans correspondance ne fait simplement rien).
 */
const COMMANDE_PRINCIPALE_COLUMN_PRIORITY = [
  (k) => k === "statut",
  (k) => k.includes("numero") && k.includes("commande"),
  (k) => k.includes("date") && k.includes("commande"),
  (k) => k === "client_code_nom",
  (k) => k.includes("description") && k.includes("commande"),
  (k) => k.includes("date") && k.includes("livraison"),
  (k) => k === "montant",
  (k) => k.includes("nombre") && k.includes("voyage")
];

/** Intitulés de colonnes du tableau des Commandes : la colonne calculée issue
 * de la fusion CLIENT CODE + CLIENT s'intitule simplement "CLIENT". Ne touche
 * à aucune autre table. */
const COMMANDE_PRINCIPALE_COLUMN_LABELS = {
  client_code_nom: "CLIENT"
};

/**
 * Remplace la paire [CLIENT CODE, CLIENT] par une SEULE colonne calculée
 * `client_code_nom`. La colonne fusionnée occupe LA POSITION ACTUELLE de la
 * colonne CLIENT (repli : celle de CLIENT CODE si seule elle existe). Si une
 * seule des deux existe, la fusion a quand même lieu ; si aucune n'existe,
 * la liste est retournée telle quelle (aucune colonne n'est inventée,
 * toujours dynamique). Fusion à l'AFFICHAGE uniquement : les données
 * FormSolution ne sont jamais modifiées et restent disponibles pour la
 * recherche et les exports.
 */
function replaceCommandeClientColumns(cols) {
  const norm = cols.map(normalizeCommandeKey);
  const codeKeys = COMMANDE_CLIENT_CODE_KEYS.map(normalizeCommandeKey);
  const nameKeys = COMMANDE_CLIENT_NAME_KEYS.map(normalizeCommandeKey);
  let codeIdx = norm.findIndex((nk) => codeKeys.includes(nk));
  let nameIdx = norm.findIndex((nk) => nameKeys.includes(nk));
  if (codeIdx < 0 && nameIdx < 0) {
    // Repli par motif si aucun candidat exact n'existe dans les données.
    codeIdx = norm.findIndex(isCommandeClientCodeKey);
    nameIdx = norm.findIndex(isCommandeClientNameKey);
  }
  if (codeIdx < 0 && nameIdx < 0) return cols;
  const insertAt = nameIdx >= 0 ? nameIdx : codeIdx;
  const remaining = cols.filter((k, i) => i !== codeIdx && i !== nameIdx);
  // Reprojection de la position d'insertion après retrait des 2 colonnes.
  const shift = [codeIdx, nameIdx].filter((i) => i >= 0 && i < insertAt).length;
  const target = Math.max(0, Math.min(insertAt - shift, remaining.length));
  return [...remaining.slice(0, target), "client_code_nom", ...remaining.slice(target)];
}

/**
 * Valeur affichée de la colonne calculée "CLIENT" du tableau des Commandes :
 * fusion à l'affichage uniquement (aucune donnée FormSolution modifiée).
 * Format demandé "CODE CLIENT / NOM CLIENT" :
 *   - les deux existants → "PACC / PACIFIQUE" ;
 *   - code seul → le code ; nom seul → le nom ;
 *   - aucun des deux → "—" (jamais undefined/null).
 * La lecture passe par la clé réelle résolue (voir resolveCommandeClientRowKey)
 * afin de tolérer toutes les orthographes du champ dans les données.
 */
function formatCommandeClientCell(row) {
  const codeKey = resolveCommandeClientRowKey(row, COMMANDE_CLIENT_CODE_KEYS, isCommandeClientCodeKey);
  const nomKey = resolveCommandeClientRowKey(row, COMMANDE_CLIENT_NAME_KEYS, isCommandeClientNameKey);
  const code = codeKey ? pickFirstRowValue(row, [codeKey]) : "";
  const nom = nomKey ? pickFirstRowValue(row, [nomKey]) : "";
  if (code && nom) return `${code} / ${nom}`;
  return code || nom || "—";
}

/** Libellé d'en-tête d'une colonne : overrides du tableau PRINCIPAL Caisse
 * (renommage "Référence" + colonne fusionnée), des tableaux de factures
 * (STATUT + CLIENT fusionnée), du tableau Carburation (volume + colonnes
 * Demande) et du tableau Guérite (RÉFÉRENCE affichée "NUMERO MOUVEMENT"),
 * sinon humanisation standard identique à tous les autres tableaux. */
function getColumnHeaderLabel(moduleKey, c) {
  if (moduleKey === "caisse_principale" && CAISSE_PRINCIPALE_COLUMN_LABELS[c]) return CAISSE_PRINCIPALE_COLUMN_LABELS[c];
  if (
    (moduleKey === "commande_principale" ||
      moduleKey === "commande" ||
      moduleKey === "voyage_principale" ||
      moduleKey === "voyage") &&
    COMMANDE_PRINCIPALE_COLUMN_LABELS[c]
  ) {
    return COMMANDE_PRINCIPALE_COLUMN_LABELS[c];
  }
  if (moduleKey === "carburation") {
    const override = CARBURATION_COLUMN_LABELS[c] || CARBURATION_COLUMN_LABELS[String(c).toLowerCase()];
    if (override) return override;
  }
  if (moduleKey === "facturation_principale" || moduleKey === "facturation") {
    const label = FACTURATION_COLUMN_LABELS[normalizeCommandeKey(c)];
    if (label) return label;
  }
  if (moduleKey === "guerite" && stripAccents(c).toLowerCase() === "reference") {
    return "NUMERO MOUVEMENT";
  }
  if (moduleKey === "voyages_a_facturer") {
    const norm = stripAccents(c).toLowerCase().replace(/[^a-z0-9]/g, "");
    const label = VOYAGES_A_FACTURER_COLUMN_LABELS[norm];
    if (label) return label;
  }
  return humanizeFieldKey(c);
}

/**
 * Tableau MOTIFS (détail Master/Detail d'une opération de caisse, moduleKey
 * "caisse_infos_motifs") : structure FIXE de 8 colonnes, dans cet ordre
 * exact — Référence, Code, Description, Désignation (ou Libellé), Unité,
 * Prix unitaire, Quantité, Montant. Tout autre champ présent dans les
 * données (ex. identifiant, groupe) est masqué de l'affichage : la donnée
 * source reste intacte et disponible pour les autres traitements.
 * Les matchers opèrent sur la clé normalisée (stripAccents + minuscules).
 */
const CAISSE_INFOS_MOTIFS_COLUMN_MATCHERS = [
  (k) => k === "reference",
  (k) => k === "code",
  (k) => k.includes("description"),
  (k) => k.includes("designation") || k.includes("libelle"),
  (k) => k.includes("unite"),
  (k) => k.includes("prix") && k.includes("unit"),
  (k) => k.includes("quantite"),
  (k) => k.includes("montant")
];

/**
 * Positionne la colonne Statut du tableau des Commandes : elle est déplacée
 * immédiatement après la colonne "Description commande" (donc juste avant
 * "Code client"), toutes les autres colonnes conservant leur ordre d'origine.
 * Repli si "Description commande" est absente : insertion juste avant
 * "Code client" ; si aucune de ces colonnes n'existe, la position d'origine
 * de Statut est conservée. Aucune colonne n'est ajoutée ni supprimée.
 */
function positionCommandeStatut(cols) {
  const statutIdx = cols.findIndex((k) => stripAccents(k).toLowerCase() === "statut");
  if (statutIdx < 0) return cols;
  const [statut] = cols.splice(statutIdx, 1);
  const norm = (k) => stripAccents(k).toLowerCase();
  const descIdx = cols.findIndex((k) => norm(k).includes("description") && norm(k).includes("commande"));
  if (descIdx >= 0) {
    cols.splice(descIdx + 1, 0, statut);
    return cols;
  }
  const codeIdx = cols.findIndex((k) => norm(k).includes("code") && norm(k).includes("client"));
  if (codeIdx >= 0) {
    cols.splice(codeIdx, 0, statut);
    return cols;
  }
  cols.splice(statutIdx, 0, statut);
  return cols;
}

/**
 * Place la colonne "Dernière mise à jour" (clé lastupdate) en DERNIÈRE
 * position de la liste de colonnes, partout où elle apparaît (Commandes,
 * Voyages, Caisse, Facturation, Carburation, Guérite, Explorateur, détails…).
 * Aucune colonne n'est ajoutée ni supprimée ; idempotent (ne fait rien si la
 * colonne est absente ou déjà en dernière position).
 */
function moveLastUpdateToEnd(cols) {
  const idx = cols.findIndex((k) => stripAccents(k).toLowerCase() === "lastupdate");
  if (idx < 0 || idx === cols.length - 1) return cols;
  const [col] = cols.splice(idx, 1);
  cols.push(col);
  return cols;
}

/** Index d'une clé dans une liste de colonnes (comparaison normalisée :
 * insensible à la casse et aux accents), sinon -1. */
function columnIndex(cols, key) {
  const norm = stripAccents(key).toLowerCase();
  return cols.findIndex((k) => stripAccents(k).toLowerCase() === norm);
}

/** Déplace la colonne `key` immédiatement avant `beforeKey` (no-op si une
 * des deux clés est absente ou si elles sont identiques). Toutes les autres
 * colonnes conservent leur ordre relatif. */
function moveColumnBefore(cols, key, beforeKey) {
  const from = columnIndex(cols, key);
  const to = columnIndex(cols, beforeKey);
  if (from < 0 || to < 0 || from === to) return cols;
  const [col] = cols.splice(from, 1);
  cols.splice(to - (from < to ? 1 : 0), 0, col);
  return cols;
}

/** Déplace la colonne `key` immédiatement après `anchorKey` (no-op si une
 * des deux clés est absente). Toutes les autres colonnes conservent leur
 * ordre relatif. */
function moveColumnAfter(cols, key, anchorKey) {
  const anchor = columnIndex(cols, anchorKey);
  const from = columnIndex(cols, key);
  if (anchor < 0 || from < 0 || from === anchor) return cols;
  const [col] = cols.splice(from, 1);
  const a = columnIndex(cols, anchorKey);
  cols.splice(a + 1, 0, col);
  return cols;
}

/** Déplace un bloc de colonnes — dans l'ordre exact de `blockKeys` —
 * immédiatement après `anchorKey` (no-op si l'ancre est absente ou si le
 * bloc est vide). Les colonnes du bloc absentes des données sont ignorées ;
 * les autres colonnes conservent leur ordre relatif. */
function moveColumnBlockAfter(cols, blockKeys, anchorKey) {
  if (columnIndex(cols, anchorKey) < 0) return cols;
  const block = [];
  blockKeys.forEach((k) => {
    const idx = columnIndex(cols, k);
    if (idx >= 0) block.push(...cols.splice(idx, 1));
  });
  if (!block.length) return cols;
  const anchor = columnIndex(cols, anchorKey);
  cols.splice(anchor + 1, 0, ...block);
  return cols;
}

/**
 * Ordre demandé pour la Liste des voyages (moduleKey "voyage_principale") :
 * 1. N° Commande en 1re position, suivie de N° Voyage (l'un ou l'autre peut
 *    être absent de la donnée) ;
 * 2. le bloc Chauffeur/Assistant juste après Remorque immatriculation ;
 * 3. chaque date immédiatement avant son lieu (départ / retour / livraison) ;
 * 4. Nombre tours immédiatement après Espace.
 * Toutes les autres colonnes conservent exactement leur position relative
 * actuelle. Aucune colonne n'est ajoutée ni supprimée (les suppressions sont
 * gérées en amont par VOYAGE_LISTE_COLUMNS_EXCLUDED).
 */
function reorderVoyageListeColumns(cols) {
  const numCommande = columnIndex(cols, "numero_commande");
  if (numCommande >= 0) cols.unshift(...cols.splice(numCommande, 1));
  const nc = columnIndex(cols, "numero_commande");
  const numVoyage = columnIndex(cols, "numero_voyage");
  if (numVoyage >= 0) {
    const target = nc >= 0 ? nc + 1 : 0;
    if (numVoyage !== target) cols.splice(target, 0, ...cols.splice(numVoyage, 1));
  }
  moveColumnBlockAfter(cols, VOYAGE_LISTE_CHAUFFEUR_ASSISTANT_BLOCK, "remorque_immatriculation");
  moveColumnBefore(cols, "date_depart", "lieu_depart");
  moveColumnBefore(cols, "date_retour", "lieu_retour");
  moveColumnBefore(cols, "date_livraison", "lieu_livraison");
  moveColumnAfter(cols, "nombre_tours", "espace");
  return cols;
}

/** Teste si une clé (normalisée) du tableau des lignes de facture doit être
 * masquée : Code client / Client (déjà représentés par la colonne "Code" /
 * "Client" du tableau principal des factures), Facturée (ne doit plus être
 * affichée) et N° Facture (déjà présent dans le tableau principal des
 * factures). Ne touche à aucune donnée, seulement à l'affichage de ce
 * tableau détaillé. */
function isFacturelignesExcludedKey(k) {
  return (
    k.includes("client") ||
    k.includes("facturee") ||
    k.includes("numero_facture") ||
    (k.includes("numero") && k.includes("facture"))
  );
}

/**
 * Tableau "Voyages à facturer" (Facturation) : ordre de colonnes demandé —
 * STATUT, N° voyage, Véhicule, NUMERO BORDEREAU, Date chargement, Montant
 * voyage, Lieu livraison, MARCHANDISE, CLIENT (fusion CODE CLIENT + NOM
 * CLIENT, voir replaceCommandeClientColumns / formatCommandeClientCell) —
 * puis toutes les autres colonnes existantes, dans leur ordre d'apparition
 * (aucune colonne masquée ni inventée : un matcher sans correspondance ne
 * fait simplement rien, et une colonne absente des données reste absente).
 */
const VOYAGES_A_FACTURER_COLUMN_PRIORITY = [
  (k) => k === "statut",
  (k) => k.includes("numero") && k.includes("voyage"),
  (k) => k.includes("vehicule") && k.includes("immatriculation"),
  (k) => k.includes("bordereau"),
  (k) => k.includes("date") && k.includes("chargement"),
  (k) => k.includes("montant") && k.includes("voyage"),
  (k) => k.includes("lieu") && k.includes("livraison"),
  (k) => k.includes("marchandise"),
  (k) => k === "client_code_nom"
];

/** Intitulés de colonnes propres au tableau "Voyages à facturer"
 * (moduleKey "voyages_a_facturer") : "NUMERO BORDEREAU" / "MARCHANDISE" tels
 * que demandés et "CLIENT" pour la colonne calculée issue de la fusion
 * CODE CLIENT + NOM CLIENT (voir replaceCommandeClientColumns).
 * Les clés sont normalisées (accents supprimés, non-alphanumériques ignorés)
 * afin de couvrir toutes les orthographes possibles du champ FormSolution
 * ("numero_bordereau", "Numero bordereau"…). Les autres colonnes conservent
 * leur libellé habituel (FIELD_LABELS / humanisation). */
const VOYAGES_A_FACTURER_COLUMN_LABELS = {
  numerobordereau: "NUMERO BORDEREAU",
  bordereau: "NUMERO BORDEREAU",
  marchandise: "MARCHANDISE",
  clientcodenom: "CLIENT"
};

/** Référence (redondante avec N° Voyage, comme pour le module Voyage) est
 * retirée du tableau "Voyages à facturer". `identifiant` reste affiché (il
 * l'est déjà via le jeu de colonnes voyage_principale utilisé auparavant). */
function isVoyagesAFacturerExcludedKey(k) {
  return k === "reference";
}

/**
 * Filet de sécurité : au-delà des noms de colonnes connus ci-dessus
 * (DYNAMIC_COLUMNS_EXCLUDED), toute AUTRE colonne d'une liste de VOYAGES
 * dont les valeurs sont systématiquement des objets/tableaux (JSON brut
 * FormSolution — structure technique liée aux événements d'un voyage,
 * jamais un champ texte destiné à l'affichage) est également masquée à
 * l'écran et à l'export, sans jamais toucher à la donnée elle-même : le
 * Master/Detail ("Voyages à facturer" → Actions DECARG → Motifs) et tout
 * traitement interne continuent de lire la ligne brute, pas cette liste
 * de colonnes affichées.
 */
function isVoyageTechnicalObjectColumn(rows, key) {
  let sawValue = false;
  for (const row of rows || []) {
    const v = row?.[key];
    if (v === undefined || v === null || v === "") continue;
    sawValue = true;
    if (typeof v !== "object") return false;
  }
  return sawValue;
}

function filterOutVoyageTechnicalColumns(cols, rows) {
  return cols.filter((k) => !isVoyageTechnicalObjectColumn(rows, k));
}

/** Union ordonnée des clés de tous les dossiers (hors clés internes "_..."). */
function collectDynamicColumns(rows, moduleKey) {
  const seen = new Set();
  const cols = [];
  (rows || []).forEach((row) => {
    Object.keys(row || {}).forEach((k) => {
      if (k.startsWith("_")) return;
      if (DYNAMIC_COLUMNS_EXCLUDED.has(k.toLowerCase())) return;
      if (moduleKey === "carburation" && CARBURATION_COLUMNS_EXCLUDED.has(k.toLowerCase())) return;
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    });
  });
  // Tableau des Commandes — MÊME présentation PARTOUT où des commandes sont
  // affichées : tableau principal (renderCommande, "commande_principale"),
  // modales KPI et Rapport/Explorateur filtré sur Commande ("commande").
  // Ordre demandé : Statut, N° Commande, Date commande, CLIENT (fusion
  // CLIENT CODE + CLIENT à l'affichage uniquement), Description commande,
  // Date livraison, Montant, Nombre voyage — puis toutes les autres colonnes
  // existantes dans leur ordre actuel. Les retraits historiques s'appliquent
  // ("reference" redondante, "lieu_chargement_precision" technique).
  if (moduleKey === "commande" || moduleKey === "commande_principale") {
    const withoutReference = cols.filter((k) => k.toLowerCase() !== "reference");
    const withoutExcluded = withoutReference.filter((k) => !COMMANDE_COLUMNS_EXCLUDED.has(k.toLowerCase()));
    const withMergedClient = replaceCommandeClientColumns(withoutExcluded);
    return moveLastUpdateToEnd(orderColumnsByPriority(withMergedClient, COMMANDE_PRINCIPALE_COLUMN_PRIORITY));
  }
  // Tableau du module VOYAGE partout où des voyages sont affichés :
  // Explorateur/Rapport filtré sur Voyage ("voyage"). Même présentation que
  // la Liste des voyages (voir "voyage_principale" ci-dessous) : ordre
  // prioritaire + fusion CLIENT — sans les exclusions dédiées au tableau
  // principal, qui restent propres à celui-ci.
  if (moduleKey === "voyage") {
    const withoutTechnical = filterOutVoyageTechnicalColumns(cols, rows);
    const withoutReference = withoutTechnical.filter((k) => k.toLowerCase() !== "reference");
    const withMergedClient = replaceCommandeClientColumns(withoutReference);
    return moveLastUpdateToEnd(orderColumnsByPriority(withMergedClient, VOYAGE_LISTE_COLUMN_PRIORITY));
  }
  // Tableau PRINCIPAL de la Liste des voyages + modales KPI renvoyant des
  // voyages ("Voyages concernés", "Liste des voyages") : réorganisation et
  // suppression des champs techniques, sans rien changer aux autres
  // tableaux qui conservent le moduleKey "voyage".
  //
  // Ordre demandé : Statut → N° Voyage → Véhicule → Chauffeur → Date départ
  // → Lieu chargement → CLIENT (fusion CODE CLIENT + CLIENT à l'affichage
  // uniquement) → Date livraison → Lieu livraison → Prix unitaire →
  // Quantité → Montant voyage → TOUTES les autres colonnes dans leur ordre
  // ACTUEL. La passe reorderVoyageListeColumns est conservée AVANT la
  // priorité : l'ordre d'entrée de orderColumnsByPriority étant l'ordre
  // actuel du tableau, les colonnes hors des 12 positions gardent
  // strictement leur ordre relatif entre elles.
  if (moduleKey === "voyage_principale") {
    const withoutTechnical = filterOutVoyageTechnicalColumns(cols, rows);
    const withoutReference = withoutTechnical.filter((k) => k.toLowerCase() !== "reference");
    const withoutExcluded = withoutReference.filter(
      (k) => !VOYAGE_LISTE_COLUMNS_EXCLUDED.has(stripAccents(k).toLowerCase())
    );
    const legacyOrdered = reorderVoyageListeColumns(withoutExcluded);
    const withMergedClient = replaceCommandeClientColumns(legacyOrdered);
    return moveLastUpdateToEnd(orderColumnsByPriority(withMergedClient, VOYAGE_LISTE_COLUMN_PRIORITY));
  }
  if (moduleKey === "caisse") {
    const debtor = cols.findIndex((k) => ["emetteur", "emetteur_nom", "debiteur_nom"].includes(k.toLowerCase()));
    const beneficiary = cols.findIndex((k) => ["beneficiaire", "beneficiaire_nom"].includes(k.toLowerCase()));
    if (debtor >= 0 && beneficiary >= 0 && beneficiary !== debtor + 1) {
      const [key] = cols.splice(beneficiary, 1);
      cols.splice(debtor + 1, 0, key);
    }
    // STATUT en première colonne, colonne technique STATUS supprimée.
    return moveLastUpdateToEnd(moveCaisseStatutFirst(cols.filter((k) => !isCaisseStatusColumnKey(k))));
  }
  // Tableau PRINCIPAL "Opérations de caisse" uniquement (voir constantes
  // ci-dessus) : la colonne technique `infos_motifs` en est retirée (affichée
  // dans le détail MOTIFS au clic), "Référence" est renommée et la paire
  // [Débiteur, Bénéficiaire] est fusionnée en une colonne calculée
  // `emetteur_beneficiaire` — à l'affichage uniquement, aucune donnée modifiée.
  // STATUT est placé en première colonne et la colonne technique STATUS est
  // supprimée (voir helpers ci-dessus).
  if (moduleKey === "caisse_principale") {
    const withoutExcluded = cols.filter((k) => !CAISSE_PRINCIPALE_COLUMNS_EXCLUDED.has(stripAccents(k).toLowerCase()));
    const withoutStatus = withoutExcluded.filter((k) => !isCaisseStatusColumnKey(k));
    return moveLastUpdateToEnd(moveCaisseStatutFirst(replaceCaisseDebtorBeneficiaryColumns(withoutStatus)));
  }
  // Sous-tableau MOTIFS d'une opération de caisse (Master/Detail) : seules
  // les 8 colonnes demandées (CAISSE_INFOS_MOTIFS_COLUMN_MATCHERS) sont
  // affichées, dans cet ordre exact — une seule colonne par emplacement
  // (la première clé rencontrée gagne, ex. "designation" OU "libelle").
  // Les autres champs éventuels présents dans infos_motifs[] (identifiant,
  // groupe…) ne sont plus affichés — la donnée source reste intacte.
  if (moduleKey === "caisse_infos_motifs") {
    const withoutTechnical = filterOutVoyageTechnicalColumns(cols, rows);
    const taken = new Set();
    const ordered = [];
    CAISSE_INFOS_MOTIFS_COLUMN_MATCHERS.forEach((match) => {
      const col = withoutTechnical.find((c) => !taken.has(c) && match(stripAccents(c).toLowerCase()));
      if (col !== undefined) {
        taken.add(col);
        ordered.push(col);
      }
    });
    return ordered;
  }
  // Tableaux du module Facturation affichant la Liste des factures — tableau
  // principal (moduleKey "facturation_principale") ET tableaux KPI qui
  // renvoient les mêmes factures + Explorateur filtré sur Facturation
  // (moduleKey "facturation") :
  //   1. "STATUT DU DOSSIER" (champ "decision" / variantes statut*dossier)
  //      supprimé de l'affichage — la donnée source reste intacte et continue
  //      d'alimenter les calculs KPI (getFactureDecisionValue) ;
  //   2. CODE + CLIENT fusionnés en une seule colonne "CLIENT" affichant
  //      "CODE / NOM" (voir replaceFactureClientColumns) ;
  //   3. STATUT (= ancien "Statut Paiement") en PREMIÈRE position via la
  //      priorité réordonnée.
  // Exclusions historiques conservées : STEP/STATUS techniques, référence
  // redondante, 2e colonne "Statut de paiement". Le tableau "Voyages à
  // facturer" et les lignes de facture (facturelignes) gardent leurs
  // branches dédiées.
  if (moduleKey === "facturation_principale" || moduleKey === "facturation") {
    // Suppression des colonnes "STEP" et "STATUS" (champs techniques FormSolution).
    const withoutStepStatus = cols.filter((k) => {
      const n = stripAccents(k).toLowerCase();
      return n !== "step" && n !== "status";
    });
    // Suppression de la colonne "Référence" (redondante avec N° Facture).
    const withoutReference = withoutStepStatus.filter((k) => stripAccents(k).toLowerCase() !== "reference");
    // Suppression de la 2e colonne "Statut de paiement" (doublon situé à
    // la fin du tableau) : seule la première occurrence est conservée,
    // elle est positionnée en 1re position par la priorité ci-dessus.
    let paiementSeen = false;
    const withoutDuplicatePaiement = withoutReference.filter((k) => {
      if (!isStatutPaiementKey(stripAccents(k).toLowerCase())) return true;
      if (paiementSeen) return false;
      paiementSeen = true;
      return true;
    });
    // Suppression de la colonne "Statut du dossier".
    const withoutDossierStatus = withoutDuplicatePaiement.filter((k) => {
      const n = stripAccents(k).toLowerCase();
      return !(n.includes("statutdossier") || (n.includes("statut") && n.includes("dossier")) || n.includes("decision"));
    });
    const withMergedClient = replaceFactureClientColumns(withoutDossierStatus);
    return moveLastUpdateToEnd(orderColumnsByPriority(withMergedClient, FACTURATION_PRINCIPALE_COLUMN_PRIORITY));
  }
  // Tableau des lignes de facture (Master/Detail), entièrement dynamique.
  if (moduleKey === "facturelignes") {
    const filtered = cols.filter((k) => !isFacturelignesExcludedKey(stripAccents(k).toLowerCase()));
    return moveLastUpdateToEnd(orderColumnsByPriority(filtered, FACTURELIGNES_COLUMN_PRIORITY));
  }
  // Tableau "Voyages à facturer" (Facturation), voir constante ci-dessus.
  // Reprend exactement le même jeu de colonnes que la Liste des voyages
  // (moduleKey "voyage_principale") : champs techniques objets retirés,
  // "reference" retirée, VOYAGE_LISTE_COLUMNS_EXCLUDED appliqué — puis
  // fusion CODE CLIENT + NOM CLIENT en une seule colonne calculée
  // "client_code_nom" (même logique que Commande/Voyage/Facturation, à
  // l'affichage uniquement) et ordre VOYAGES_A_FACTURER_COLUMN_PRIORITY.
  if (moduleKey === "voyages_a_facturer") {
    const withoutTechnical = filterOutVoyageTechnicalColumns(cols, rows);
    const withoutReference = withoutTechnical.filter((k) => stripAccents(k).toLowerCase() !== "reference");
    const withoutExcluded = withoutReference.filter(
      (k) => !VOYAGE_LISTE_COLUMNS_EXCLUDED.has(stripAccents(k).toLowerCase())
    );
    const filtered = withoutExcluded.filter((k) => !isVoyagesAFacturerExcludedKey(stripAccents(k).toLowerCase()));
    const withMergedClient = replaceCommandeClientColumns(filtered);
    return moveLastUpdateToEnd(orderColumnsByPriority(withMergedClient, VOYAGES_A_FACTURER_COLUMN_PRIORITY));
  }
  // Sous-tableau "Charges d'un voyage" (Master/Detail de la Liste des
  // voyages) : colonnes 100% dynamiques issues des champs réellement
  // renvoyés par la Vue pour les actions ETAFMCHF / ETAFMACHF / DECARG /
  // CARBVEH (montant, montant_decaisse_facture, beneficiaire, observations,
  // volume_carburant… apparaissent automatiquement, sans codage en dur). On
  // masque uniquement les colonnes dont la valeur est systématiquement un
  // objet/tableau JSON brut (ex. Motifs), comme sur les tableaux principaux.
  if (moduleKey === "voyage_charges") {
    return moveLastUpdateToEnd(filterOutVoyageTechnicalColumns(cols, rows));
  }
  // Tableau "Registre des mouvements" (Guérite) — tableau principal ET
  // drilldowns KPI (même moduleKey "guerite") :
  //   1. "Décision sortie" (decision_sortie) et "Matériel" (materiel) sont
  //      masquées de l'affichage (la donnée reste disponible en arrière-plan :
  //      materiel est réutilisée au clic pour le détail "Matériels du
  //      mouvement", dans renderGuerite) ;
  //   2. "Statut" est déplacé en PREMIÈRE position ;
  //   3. "Date entree" + "Heure entree" sont déplacées immédiatement après
  //      "Heure sortie" (repli : après "Date sortie" si heure_sortie absente).
  // Toutes les autres colonnes conservent leur nom, leur position relative et
  // leurs données. Aucune donnée, API ni logique métier n'est modifiée.
  if (moduleKey === "guerite") {
    const EXCLUDED_GUERITE_COLUMNS = new Set(["decision_sortie", "materiel"]);
    const withoutExcluded = cols.filter((k) => !EXCLUDED_GUERITE_COLUMNS.has(stripAccents(k).toLowerCase()));
    const statutIdx = withoutExcluded.findIndex((k) => stripAccents(k).toLowerCase() === "statut");
    if (statutIdx > 0) withoutExcluded.unshift(withoutExcluded.splice(statutIdx, 1)[0]);
    const anchor = columnIndex(withoutExcluded, "heure_sortie") >= 0 ? "heure_sortie" : "date_sortie";
    moveColumnBlockAfter(withoutExcluded, ["date_entree", "heure_entree"], anchor);
    return moveLastUpdateToEnd(withoutExcluded);
  }
  return moveLastUpdateToEnd(cols);
}

/** Déduit un type d'affichage (badge / date / montant / litres / ref / texte) à partir du nom de la clé. */
function inferDynamicCellType(key) {
  const k = key.toLowerCase();
  if (k === "statut" || k.includes("statut") || k.includes("decision")) return "badge";
  if (k.includes("montant") || k.includes("prix") || k.includes("cout")) return "money";
  if (k === "carburant" || k.includes("litre")) return "litres";
  if (k.includes("date") || k === "lastupdate" || k === "heure_sortie") return "date";
  if (
    k === "reference" ||
    k === "uuid" ||
    k.includes("numero_") ||
    k.includes("immatriculation")
  )
    return "ref";
  return "text";
}

/**
 * Modification Ravitaillement (table Carburation) — les cellules contenant
 * un objet JSON (owner, lastUser, etc.) ne doivent plus afficher l'objet
 * complet mais uniquement sa valeur texte utile.
 */
function extractObjectText(obj) {
  if (!obj || typeof obj !== "object") return null;
  const candidate = obj.text ?? obj.nom ?? obj.name ?? obj.libelle ?? obj.label ?? obj.value ?? obj.id;
  if (candidate === undefined || candidate === null || candidate === "") return null;
  return String(candidate);
}

/**
 * Modification Ravitaillement (table Carburation) — colonne "Carburation" :
 * n'affiche jamais l'objet complet (Pompe1/Pompe2/Cuves/Pompes) mais
 * uniquement la quantité DEMANDÉE lors de la création de la demande de
 * carburation (carburation.Demande.quantite), exprimée en litres.
 *
 * Important : cette colonne représente la quantité demandée, et non la
 * quantité réellement exécutée/consommée. On n'utilise donc plus ici les
 * valeurs issues de Execution / Execution.consommation /
 * Execution.consommation_index ou toute autre valeur de consommation
 * réelle (ancien calcul : somme Execution.Pompe1/Pompe2.quantite_consomme_index).
 */
function computeRavitaillementQuantite(carburationObj) {
  if (!carburationObj || typeof carburationObj !== "object") return null;
  // Pour un dossier exécuté, la cellule reprend le même volume distribué
  // que le KPI : ainsi le total visible dans le détail est vérifiable.
  if (typeof getVolumeRavitaillementDistribue === "function") {
    const distribue = getVolumeRavitaillementDistribue({ carburation: carburationObj });
    if (distribue !== null) return distribue;
  }
  let quantite = getNestedValue(carburationObj, "Demande.quantite");
  // Repli : recherche profonde si la structure réelle diffère du chemin
  // Demande.quantite attendu (ex. Demande à un autre niveau du dossier).
  if (quantite === undefined) {
    const demande = findValueByKeyDeep(carburationObj, "demande");
    if (demande && typeof demande === "object") quantite = findValueByKeyDeep(demande, "quantite");
  }
  if (quantite === undefined || quantite === null) return null;
  return parseAmount(quantite);
}

/** Champs de carburation.Demande.* correspondant aux colonnes virtuelles
 * "demande_*" du tableau Carburation (voir getRavitaillementDisplayColumns). */
const RAVITAILLEMENT_DEMANDE_FIELD_BY_COLUMN = {
  demande_motif: "motif",
  demande_date: "date",
  demande_demandeur: "demandeur",
  demande_lieu: "lieu",
  demande_chauffeur: "chauffeur",
  demande_numero_voyage: "numero_voyage"
};

/**
 * Valeur d'une colonne du tableau Carburation : pour les colonnes virtuelles
 * "demande_*", lit le champ correspondant dans la structure imbriquée
 * carburation.Demande.<champ> (tolérante à la casse via findValueByKeyDeep,
 * comme computeRavitaillementQuantite) ; pour toute autre colonne, lit la
 * valeur au niveau racine de la ligne, comme les autres tableaux. Les données
 * FormSolution ne sont jamais modifiées.
 */
function resolveRavitaillementCellValue(row, column) {
  const field = RAVITAILLEMENT_DEMANDE_FIELD_BY_COLUMN[column];
  if (!field) return row[column];
  const carburationObj = row && typeof row === "object" ? row.carburation : undefined;
  const demande =
    carburationObj && typeof carburationObj === "object"
      ? findValueByKeyDeep(carburationObj, "demande")
      : undefined;
  if (!demande || typeof demande !== "object") return undefined;
  return findValueByKeyDeep(demande, field);
}

/**
 * Formate une valeur brute FormSolution pour affichage cellule, selon le
 * type déduit. `key` et `moduleKey` sont optionnels : ils ne changent le
 * comportement que pour le module "carburation" (table Ravitaillement),
 * afin de ne rien modifier ailleurs (Commandes, Voyages, Caisse,
 * Facturation, Guérite).
 */
function formatDynamicCellValue(value, type, key, moduleKey, withUnit = false) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (moduleKey === "caisse" && String(key).toLowerCase().includes("motif") && typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      const item = Array.isArray(parsed) ? parsed[0] : parsed;
      if (item?.designation || item?.libelle || item?.label) return item.designation || item.libelle || item.label;
    } catch (e) {
      // Valeur déjà textuelle : elle est conservée telle quelle.
    }
  }
  if (typeof value === "object") {
    if (moduleKey === "caisse" && String(key).toLowerCase().includes("motif")) {
      const item = Array.isArray(value) ? value[0] : value;
      return item?.designation || item?.libelle || item?.label || "—";
    }
    if (moduleKey === "carburation") {
      if (key && String(key).toLowerCase() === "carburation") {
        const total = computeRavitaillementQuantite(value);
        if (total === null) return "—";
        // L'en-tête de la colonne ("Volume carburant (L)") porte déjà l'unité :
        // les cellules affichent la valeur sans le suffixe " L" (ex. "940").
        const s = Number(total).toFixed(1);
        return s.endsWith(".0") ? s.slice(0, -2) : s;
      }
      return extractObjectText(value) || "—";
    }
    try {
      return JSON.stringify(value).slice(0, 80);
    } catch (e) {
      return "—";
    }
  }
  if (type === "money") {
    const n = parseAmount(value);
    return n ? formatMoney(n, withUnit) || String(value) : String(value);
  }
  if (type === "litres") {
    const n = parseAmount(value);
    if (!n) return String(value);
    // Liste des voyages (moduleKey "voyage_principale") et tableau "Voyages
    // à facturer" (moduleKey "voyages_a_facturer") : la colonne "Carburant
    // (L)" porte déjà l'unité dans son en-tête → les cellules affichent la
    // valeur sans le suffixe " L" (ex. "350"). Seule cette colonne est
    // concernée ; partout ailleurs l'unité reste affichée.
    if (
      (moduleKey === "voyage_principale" || moduleKey === "voyages_a_facturer") &&
      String(key).toLowerCase() === "carburant"
    ) {
      const s = Number(n).toFixed(1);
      return s.endsWith(".0") ? s.slice(0, -2) : s;
    }
    return formatLitres(n) || String(value);
  }
  if (type === "date") {
    return formatDate(value) || String(value);
  }
  // Vrais nombres (JSON) : séparateur de milliers. Les références (type "ref") et les
  // chaînes (téléphones, codes) restent telles quelles.
  if (type !== "ref" && typeof value === "number" && Number.isFinite(value)) {
    return Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  }
  return String(value);
}

/**
 * Rendu du sous-tableau "Detail" (Master/Detail) : réutilise exactement la
 * même logique de colonnes/formatage/badges que renderDynamicTable (aucun
 * composant dupliqué), avec les montants affichés unité comprise (ex.
 * "31 500 FCFA") comme demandé pour ce tableau précis.
 * @param {string} [emptyMessage] message affiché quand aucun détail ;
 *   défaut "Aucune ligne de facture" (comportement Facturation inchangé).
 */
function buildDetailTableHtml(rows, columns, moduleKey, emptyMessage) {
  if (!rows.length || !columns.length) {
    const msg = emptyMessage || "Aucune ligne de facture";
    return `<div class="empty-state empty-state--inline"><i class="bi bi-inbox"></i><p>${msg}</p></div>`;
  }
  // Convention numérique globale : MÊME règle que les tableaux principaux
  // (en-tête aligné si colonne entièrement numérique, cellules détectées
  // par la valeur source) — aucun comportement distinct pour les tableaux
  // imbriqués.
  const theadHtml = `<tr>${columns
    .map((c) =>
      `<th${isNumericColumnValues(rows, c, inferDynamicCellType(c)) ? ' class="cell-num"' : ""}>${humanizeFieldKey(c)}</th>`
    )
    .join("")}</tr>`;
  const tbodyHtml = rows
    .map((row) => {
      const cells = columns
        .map((c) => {
          const type = inferDynamicCellType(c);
          if (type === "badge") return `<td>${badgeHtml(row[c] ?? "—")}</td>`;
          const val = formatDynamicCellValue(row[c], type, c, moduleKey, true);
          if (type === "ref") return `<td class="ref">${val}</td>`;
          if (type === "date") return `<td class="mono">${val}</td>`;
          if (type === "money" || type === "litres") return `<td class="mono cell-num">${val}</td>`;
          if (isNumericData(row[c])) return `<td class="cell-num">${val}</td>`;
          return `<td>${val}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<div class="detail-table-wrap"><table class="data-table"><thead>${theadHtml}</thead><tbody>${tbodyHtml}</tbody></table></div>`;
}

/**
 * Délégation de clic Master/Detail : toute la ligne d'une facture est
 * cliquable (aucun bouton/icône ajouté). Une seule facture développée à
 * la fois — ouvrir une facture referme automatiquement la précédente. Le
 * tableau des lignes de facture est le <tr class="row-detail"> qui suit
 * immédiatement la ligne cliquée (paire toujours consécutive dans le DOM).
 */
function bindMasterDetailToggle(tbody) {
  if (tbody.dataset.masterDetailBound === "1") return;
  tbody.dataset.masterDetailBound = "1";
  tbody.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.row-clickable");
    if (!tr || tr.parentElement !== tbody) return;
    const detailRow = tr.nextElementSibling;
    if (!detailRow || !detailRow.classList.contains("row-detail")) return;
    const willOpen = !tr.classList.contains("is-open");
    tbody.querySelectorAll(":scope > tr.row-clickable.is-open").forEach((other) => {
      if (other === tr) return;
      other.classList.remove("is-open");
      const otherDetail = other.nextElementSibling;
      if (otherDetail && otherDetail.classList.contains("row-detail")) otherDetail.classList.remove("is-open");
    });
    tr.classList.toggle("is-open", willOpen);
    detailRow.classList.toggle("is-open", willOpen);
  });
}

/**
 * Rendu générique "toutes colonnes" pour les 6 applications.
 * @param {string} theadId  id du <thead> à générer dynamiquement
 * @param {string} tbodyId  id du <tbody> à générer dynamiquement
 * @param {Array}  rawRows  dossiers FormSolution bruts (déjà filtrés/triés en amont)
 * @param {string} [moduleKey] clé du module ("carburation" pour la table
 *   Ravitaillement) — n'active un comportement d'affichage particulier que
 *   pour ce module, sans rien changer aux 5 autres tables.
 * @param {Object} [detailOptions] Active le Master/Detail (ligne cliquable
 *   qui développe un sous-tableau juste en dessous, une seule ligne ouverte
 *   à la fois) quand fourni. Non fourni (comportement par défaut) : aucun
 *   changement pour les tables existantes.
 *   - getDetailRows(row): retourne le tableau de sous-lignes d'un `row`
 *     (ex. row.facturelignes).
 *   - detailModuleKey: clé transmise à collectDynamicColumns() pour
 *     l'ordre logique des colonnes du sous-tableau.
 *   - buildDetailHtml(row): variante avancée — quand fournie, remplace
 *     entièrement getDetailRows/buildDetailTableHtml pour ce tableau et
 *     retourne directement le HTML du sous-tableau (utilisée pour un
 *     Master/Detail à PLUSIEURS niveaux, ex. "Voyages à facturer" →
 *     Actions DECARG → Motifs, voir buildActionsDecargTableHtml()
 *     dans apps.js). N'affecte aucun tableau existant qui continue
 *     d'utiliser getDetailRows.
 *   - afterRender(tbody): callback optionnel appelé une fois le tbody
 *     rempli, pour brancher un Master/Detail imbriqué supplémentaire
 *     (ex. bindMasterDetailToggle() sur les sous-tableaux générés par
 *     buildDetailHtml).
 */
/**
 * Sous-tableaux (Master/Detail) : true = le détail s'ouvre dans le PANNEAU de détail commun à
 * tous les tableaux (champs de la ligne + sous-tableaux) ; false = ancien dépliement sous la
 * ligne. L'ancien mode est conservé uniquement pour pouvoir revenir en arrière.
 */
const DETAIL_IN_DRAWER = true;

/** Repère placé dans la 1re cellule d'une ligne qui possède un sous-tableau. */
function rowExpandIconHtml() {
  // Panneau commun : le repère est posé en CSS (tr[data-has-detail]) car la 1re colonne peut être un badge.
  return DETAIL_IN_DRAWER ? "" : `<span class="row-expand-icon" aria-hidden="true"></span>`;
}

/**
 * HTML du sous-tableau d'une ligne (construit à la demande, jamais pour toutes les lignes).
 * Même rendu qu'avant : buildDetailHtml(row) ou tableau des lignes de détail (getDetailRows).
 */
function getRowDetailHtml(detailOptions, row) {
  if (typeof detailOptions.buildDetailHtml === "function") return detailOptions.buildDetailHtml(row);
  const detailRows = detailOptions.getDetailRows(row) || [];
  const detailColumns = moveLastUpdateToEnd(
    detailOptions.forcedDetailColumns || collectDynamicColumns(detailRows, detailOptions.detailModuleKey)
  );
  return buildDetailTableHtml(detailRows, detailColumns, detailOptions.detailModuleKey, detailOptions.emptyMessage);
}

function renderDynamicTable(theadId, tbodyId, rawRows, moduleKey, forcedColumns, detailOptions, headerRows, controlsState, emptyMessage) {
  const thead = document.getElementById(theadId);
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;

  const rows = rawRows || [];
  const columns = moveLastUpdateToEnd(forcedColumns || collectDynamicColumns(rows, moduleKey));
  const canExpand =
    typeof detailOptions?.getDetailRows === "function" || typeof detailOptions?.buildDetailHtml === "function";

  // Convention numérique globale : détection PAR COLONNE (isNumericColumnValues)
  // sur le jeu de lignes complet — headerRows = jeu filtré complet quand le
  // tableau est paginé via initPaginatedDynamicTable, sinon les lignes rendues —
  // afin que l'alignement de l'en-tête reste stable d'une page à l'autre.
  // Les valeurs brutes du module Carburation passent par le résolveur dédié.
  const headerSource = headerRows || rows;
  const resolveHeaderValue =
    moduleKey === "carburation" ? (row, c) => resolveRavitaillementCellValue(row, c) : null;
  const numericColumns = new Set(
    columns.filter((c) => isNumericColumnValues(headerSource, c, inferDynamicCellType(c), resolveHeaderValue))
  );

  if (thead) {
    thead.innerHTML = columns.length
      ? controlsState
        ? // Tableau principal : en-tête triable + ligne de recherche par
          // colonne (les tableaux imbriqués n'utilisent JAMAIS ce chemin).
          buildMainTableHeadHtml(columns, (c) => getColumnHeaderLabel(moduleKey, c), numericColumns, controlsState)
        : `<tr>${columns
            .map(
              (c) =>
                `<th${numericColumns.has(c) ? ' class="cell-num"' : ""}>${getColumnHeaderLabel(moduleKey, c)}</th>`
            )
            .join("")}</tr>`
      : "<tr><th>—</th></tr>";
  }

  // Dossiers réellement vides (toutes colonnes manquantes) exclus de l'affichage.
  const rowsNonVides = rows.filter((row) =>
    columns.some((c) => {
      const v = moduleKey === "carburation" ? resolveRavitaillementCellValue(row, c) : row[c];
      return v !== undefined && v !== null && v !== "";
    })
  );

  tbody.__rows = rowsNonVides; // lignes de données affichées (lues par le panneau de détail)
  tbody.__detailOptions = canExpand && DETAIL_IN_DRAWER ? detailOptions : null;

  if (!rowsNonVides.length) {
    // L'en-tête ci-dessus reste INTACT (colonnes, loupes, champs ouverts,
    // tri) : seule la zone des lignes affiche l'état vide. Le colspan
    // conserve la largeur réelle du tableau (scroll horizontal préservé).
    tbody.innerHTML = `<tr><td colspan="${columns.length || 1}">
      <div class="empty-state"><i class="bi bi-inbox"></i><p>${emptyMessage || "Aucune donnée disponible"}</p></div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = rowsNonVides
    .map((row, rowIdx) => {
      const cells = columns
        .map((c, i) => {
          // NUMERO CARBURATION (colonne "name" du tableau Carburation) :
          // même rendu bleu (.ref) que l'ancien "Numéro voyage".
          const type =
            moduleKey === "carburation" && String(c).toLowerCase() === "name"
              ? "ref"
              : inferDynamicCellType(c);
          if (type === "badge" || (moduleKey === "caisse" && c.toLowerCase() === "type") || (moduleKey === "caisse_principale" && c.toLowerCase() === "type")) {
            return `<td>${badgeHtml(row[c] || "—")}</td>`;
          }
          // Colonne calculée "EMETTEUR/BENEFICIAIRE" du tableau principal
          // Caisse : fusion à l'affichage de Débiteur + Bénéficiaire (aucune
          // donnée source modifiée ; le détail MOTIFS lit toujours la ligne
          // brute avec infos_motifs).
          if (moduleKey === "caisse_principale" && c === "emetteur_beneficiaire") {
            const icon = canExpand && i === 0 ? rowExpandIconHtml() : "";
            return `<td>${icon}${formatCaisseEmetteurBeneficiaireCell(row)}</td>`;
          }
          // Colonne calculée "CLIENT" des tableaux Commande, Voyage,
          // Facturation ET "Voyages à facturer" (principaux, modales KPI et
          // Rapport) : fusion à l'affichage de CLIENT CODE + CLIENT ("CODE /
          // NOM", aucune donnée source modifiée ; la recherche lit le texte
          // de la ligne, donc code et nom restent recherchables).
          if (
            (moduleKey === "commande_principale" ||
              moduleKey === "commande" ||
              moduleKey === "voyage_principale" ||
              moduleKey === "voyage" ||
              moduleKey === "facturation_principale" ||
              moduleKey === "facturation" ||
              moduleKey === "voyages_a_facturer") &&
            c === "client_code_nom"
          ) {
            const icon = canExpand && i === 0 ? rowExpandIconHtml() : "";
            const merged =
              moduleKey === "facturation_principale" || moduleKey === "facturation"
                ? formatFactureClientCell(row)
                : formatCommandeClientCell(row);
            return `<td>${icon}${merged}</td>`;
          }
          const raw = moduleKey === "carburation" ? resolveRavitaillementCellValue(row, c) : row[c];
          const val = formatDynamicCellValue(raw, type, c, moduleKey);
          // Icône d'expansion (Master/Detail) : uniquement sur la 1re cellule,
          // qui conserve son layout actuel (jamais ré-alignée à droite).
          const expandFirst = canExpand && i === 0;
          const icon = expandFirst ? rowExpandIconHtml() : "";
          if (type === "ref") return `<td class="ref">${icon}${val}</td>`;
          if (type === "date") return `<td class="mono">${icon}${val}</td>`;
          // Convention numérique globale : money/litres → colonne numérique
          // par définition ; colonne "Volume carburant (L)" (carburation) idem ;
          // tout autre type → détection par la VALEUR SOURCE brute (avant
          // formatage), donc toute nouvelle colonne numérique est alignée
          // automatiquement. Badges/dates/références exclus ci-dessus.
          const numericByType =
            type === "money" ||
            type === "litres" ||
            (moduleKey === "carburation" && String(c).toLowerCase() === "carburation");
          if (!expandFirst && (numericByType || isNumericData(raw))) {
            return `<td class="${numericByType ? "mono " : ""}cell-num">${icon}${val}</td>`;
          }
          if (numericByType) return `<td class="mono">${icon}${val}</td>`;
          return `<td>${icon}${val}</td>`;
        })
        .join("");

      if (!canExpand) return `<tr>${cells}</tr>`;

      // Détail dans le panneau commun : une seule ligne ; le sous-tableau n'est construit
      // qu'à l'ouverture (beaucoup moins d'éléments cachés dans la page).
      if (DETAIL_IN_DRAWER) return `<tr data-row-idx="${rowIdx}" data-has-detail>${cells}</tr>`;

      // Master/Detail : toute la ligne est cliquable (pas de bouton), le
      // sous-tableau (facturelignes) est le <tr> juste en dessous, replié
      // par défaut. Colonnes 100% dynamiques : générées à partir des seules
      // propriétés réellement présentes dans les sous-lignes.
      const detailHtml = getRowDetailHtml(detailOptions, row);
      return (
        `<tr class="row-clickable">${cells}</tr>` +
        `<tr class="row-detail"><td colspan="${columns.length}">${detailHtml}</td></tr>`
      );
    })
    .join("");

  if (canExpand && !DETAIL_IN_DRAWER) {
    bindMasterDetailToggle(tbody);
    if (typeof detailOptions.afterRender === "function") detailOptions.afterRender(tbody);
  }

  // Zébrage d'affichage (lignes de données visibles, sous-tableaux inclus).
  applyZebraStriping(tbody);
}

/**
 * Modification Statistiques — affiche une statistique "Top" (Clients,
 * Chauffeurs, Véhicules) sous forme de tableau ET d'histogramme, à partir
 * des mêmes items ({name, value, raw}) déjà calculés par les fonctions
 * compute Top* de metrics.js. Réutilise renderTable() et createBarChart(),
 * aucune logique métier dupliquée.
 */
function renderTopStat(tbodyId, chartId, items, color) {
  renderTable(
    tbodyId,
    items.map((x) => ({ name: x.name, value: x.value })),
    [
      { key: "name", type: "ref" },
      { key: "value", type: "mono" }
    ]
  );

  createBarChart(
    chartId,
    items.length ? items.map((x) => x.name) : ["—"],
    [barDataset("Valeur", items.length ? items.map((x) => x.raw ?? 0) : [0], color)],
    { plugins: { legend: { display: false } } }
  );
}

function renderTopList(containerId, items) {
  const el = document.getElementById(containerId);
  if (!el) return;

  if (!items.length) {
    el.innerHTML = `<div class="empty-state"><i class="bi bi-inbox"></i><p>Aucune donnée disponible</p></div>`;
    return;
  }

  const rankClass = ["gold", "silver", "bronze"];
  el.innerHTML = items
    .map(
      (item, i) => `
    <div class="top-list__row">
      <div class="top-list__left">
        <span class="top-list__rank ${rankClass[i] || ""}">${i + 1}</span>
        <span class="top-list__name">${item.name}</span>
      </div>
      <span class="top-list__value font-mono">${item.value}</span>
    </div>`
    )
    .join("");
}
