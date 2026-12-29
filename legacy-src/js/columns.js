/**
 * Tableaux lisibles sur mobile, tablette et ordinateur.
 *
 *  - Colonnes PRIORITAIRES par tableau : seules les plus utiles sont affichées
 *    par défaut (8 sur grand écran, 7 sur ordinateur, 6 sur tablette, 4 sur mobile) ; bouton
 *    « Colonnes » pour afficher/masquer les autres. Choix mémorisé par tableau.
 *  - Les colonnes masquées restent dans le DOM (display:none) : la recherche,
 *    le tri et les exports CSV/PDF continuent de voir TOUTES les colonnes.
 *  - Mobile (< 768 px) : chaque ligne devient une carte.
 *  - Clic sur une ligne : panneau avec TOUS les champs (y compris masqués).
 *  - Densité (confortable / compact) et taille de page (25 / 50 / 100).
 *
 * Fonctionne par observation du DOM : les moteurs de tableaux existants
 * (tables.js) ne sont pas modifiés pour le rendu des colonnes.
 */
const ColumnManager = (() => {
  const PREF_PREFIX = "jtm:cols:v1:";
  const KEY_DENSITY = "jtm:density";
  const KEY_PAGE_SIZE = "jtm:pagesize";
  const PAGE_SIZES = [25, 50, 100];
  const MIN_TABLE_COLUMNS_FOR_DRAWER = 4;

  // ───────────────── Colonnes prioritaires ─────────────────
  // Pour chaque tableau (id du <tbody> sans « tbody- »), liste ORDONNÉE de motifs.
  // Chaque motif désigne UNE colonne ; l'ordre = priorité (mobile = les 4 premiers).
  // Le texte comparé = clé du champ + libellé, sans accents ni ponctuation.
  // Un motif sans correspondance est ignoré (aucune colonne n'est inventée).
  const GENERIC = [
    /statut|status|decision/,
    /numero|\bn\b|reference|\bref\b/,
    /client/,
    /nom|designation|libelle|immatriculation|vehicule|chauffeur/,
    /montant|total|volume|quantite|prix/,
    /date/,
    /lieu|trajet|depart|livraison/
  ];
  const PRIORITIES = {
    // Applications
    commande: [/statut/, /numero commande|\bn commande|reference|numero/, /client/, /montant|total|prix/, /date commande/, /lieu chargement/, /lieu livraison/, /description/],
    voyage: [/statut/, /numero voyage|\bn voyage/, /client/, /chauffeur/, /immatriculation tracteur|tracteur|immatriculation|vehicule/, /lieu depart/, /lieu livraison|lieu arrivee|destination/, /date depart/, /numero commande/],
    caisse: [/statut/, /numero de l operation|numero operation|reference/, /type/, /emetteur|beneficiaire/, /montant/, /date operation|date/, /motif|libelle|description/],
    // Carburation = liste des ravitaillements (colonnes imposées par getRavitaillementDisplayColumns)
    carburation: [/statut/, /immatriculation|vehicule/, /numero carburation|\bname\b/, /volume/, /^date$/, /^lieu$/, /chauffeur/, /demandeur/],
    // Rapport de carburation (11 colonnes) : stocks et consommation en priorité
    rapport: [/^date$/, /^quantite consommee$/, /stock ouverture/, /stock fermeture/, /ecart theorique/, /ecart pompiste/, /stock theorique/, /quantite l/],
    ravitaillements: [/^date$/, /^quantite$/, /cuve 20/, /cuve 30/, /autres/],
    // Générateur de rapports (report-builder.js) : colonnes choisies par l'utilisateur, toutes affichées
    report: "all",
    facturation: [/statut/, /numero facture|\bn facture/, /client/, /montant ttc|montant/, /montant ht/, /date facture|date/, /echeance/, /immatriculation/],
    "voyages-a-facturer": [/numero bordereau|bordereau/, /client/, /marchandise/, /numero voyage|\bn voyage/, /statut/, /date/, /montant/],
    guerite: [/decision|statut/, /immatriculation|vehicule/, /chauffeur/, /date sortie/, /heure sortie/, /demandeur/, /motif/, /type/],
    employes: [/^nom\b|\bnom$/, /prenom/, /fonction/, /telephone/, /matricule/, /lieu/],
    "vehicules-parc": [/immatriculation/, /statut/, /categorie/, /marque/, /modele/, /identifiant/, /chassis/],
    // Alertes et Incidents
    alertes: [/gravite/, /alerte/, /reference/, /depuis/, /type/, /detail/],
    // Tableau de bord, Rapports, Exploitation
    voyages: [/statut/, /numero/, /trajet/, /chauffeur/, /camion/, /depart/, /assistant/],
    explorer: [/statut/, /reference/, /application/, /montant/, /date/],
    "exploit-vehicules-mission": [/immatriculation|immat/, /statut/, /voyage/, /chauffeur/, /client/, /retour/, /depart/, /assistant/, /categorie/],
    "exploit-chauffeurs-mission": [/^nom\b|\bnom$/, /statut/, /vehicule/, /voyage/, /client/, /retour/, /depart/, /fonction/],
    "exploit-assistants-mission": [/^nom\b|\bnom$/, /statut/, /vehicule/, /voyage/, /client/, /retour/, /depart/],
    // Statistiques
    "stat-util-vehicules": [/rang/, /vehicule/, /utilisation/, /nombre de voyages/, /immatriculation/, /identifiant/],
    "stat-util-chauffeurs": [/rang/, /chauffeur/, /utilisation/, /nombre de voyages/, /matricule/],
    "stat-rentables": [/rang/, /chauffeur/, /nombre de voyages/, /matricule/],
    "stat-commerciaux": [/rang/, /commercial/, /nombre de commandes/, /clients distincts/],
    "stat-logisticiens": [/rang/, /logisticien/, /nombre de voyages/],
    "stat-gestionnaires": [/rang/, /gestionnaire/, /nombre de dossiers/]
  };

  // Colonne qui identifie une ligne (titre de la carte mobile et du panneau de détail).
  const IDENTITY = /numero|\bn\b|reference|bordereau|immatriculation|^nom\b|^rang|^application|^date$/;
  function titleColumn(t) {
    const shown = t.cols.filter((c) => c.hideable && t.visible.has(c.id));
    return shown.find((c) => IDENTITY.test(norm(c.label))) || shown[0] || null;
  }

  /** Le panneau de détail est actif sur les tableaux de 4 colonnes ou plus, et sur ceux qui ont un sous-tableau. */
  const drawerEnabled = (t) => t.drawerBase || !!t.tbody.__detailOptions;

  const tables = {}; // key -> { table, thead, tbody, key, cols:[{id,label,key}], pref, styleEl, btn }
  let popover = null;
  let popoverKey = null;
  let popoverAnchor = null; // bouton « Colonnes » auquel la bulle est rattachée
  let drawerEl = null;
  let drawerInstance = null;

  // ───────────────── Utilitaires ─────────────────
  const norm = (s) =>
    stripAccents(String(s || "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* indisponible */ } }
  };

  function defaultCount() {
    const w = window.innerWidth;
    return w >= 1536 ? 8 : w >= 1200 ? 7 : w >= 768 ? 6 : 4;
  }
  const isPhone = () => window.innerWidth < 768;

  function thLabel(th) {
    const c = th.cloneNode(true);
    c.querySelectorAll(".pdt-sort-ind, .pdt-lens, input, button").forEach((n) => n.remove());
    return c.textContent.replace(/\s+/g, " ").trim();
  }

  /** Colonnes du <thead> (première ligne uniquement ; la 2e ligne = champs de filtre). */
  function readColumns(t) {
    const row = t.thead && t.thead.querySelector(":scope > tr");
    if (!row) return [];
    const seen = {};
    return Array.from(row.children).map((th, index) => {
      const label = thLabel(th);
      const fieldKey = th.dataset.pdtSort || th.dataset.sortKey || "";
      let id = norm(fieldKey || label);
      if (seen[id]) id += "#" + seen[id]++; else seen[id] = 1;
      const noExport = th.hasAttribute("data-no-export"); // ex. colonne « Actions »
      return { index, id, label, fieldKey, hideable: label !== "" && !noExport, noExport };
    });
  }

  // ───────────────── Choix des colonnes affichées ─────────────────
  function defaultVisible(t) {
    const hideable = t.cols.filter((c) => c.hideable);
    const limit = defaultCount();
    if (hideable.length <= limit || PRIORITIES[t.key] === "all") return new Set(t.cols.map((c) => c.id));

    const rules = PRIORITIES[t.key] || GENERIC;
    const chosen = [];
    rules.forEach((re) => {
      if (chosen.length >= limit) return;
      // Libellé seul (motifs ancrés comme /^date$/) OU clé + libellé (ex. « numero commande »).
      const hit = hideable.find(
        (c) => !chosen.includes(c) && (re.test(norm(c.label)) || re.test(norm(c.fieldKey + " " + c.label)))
      );
      if (hit) chosen.push(hit);
    });
    // Jamais un tableau quasi vide : on complète avec les premières colonnes.
    for (const c of hideable) {
      if (chosen.length >= Math.min(4, limit)) break;
      if (!chosen.includes(c)) chosen.push(c);
    }
    const ids = new Set(chosen.map((c) => c.id));
    t.cols.filter((c) => !c.hideable).forEach((c) => ids.add(c.id)); // colonnes d'action
    return ids;
  }

  function loadPref(key) {
    try {
      const p = JSON.parse(store.get(PREF_PREFIX + key) || "null");
      return p && Array.isArray(p.show) && Array.isArray(p.known) ? p : null;
    } catch (_) { return null; }
  }

  function visibleSet(t) {
    const def = defaultVisible(t);
    if (!t.pref) return def;
    // Colonnes choisies par l'utilisateur ; une colonne apparue depuis suit la règle par défaut.
    const known = new Set(t.pref.known);
    const show = new Set(t.pref.show);
    const out = new Set();
    t.cols.forEach((c) => {
      if (!c.hideable) out.add(c.id);
      else if (known.has(c.id) ? show.has(c.id) : def.has(c.id)) out.add(c.id);
    });
    // Garde-fou : jamais zéro colonne affichée.
    if (!t.cols.some((c) => c.hideable && out.has(c.id))) return def;
    return out;
  }

  function savePref(t, visible) {
    t.pref = { show: t.cols.filter((c) => visible.has(c.id)).map((c) => c.id), known: t.cols.map((c) => c.id) };
    store.set(PREF_PREFIX + t.key, JSON.stringify(t.pref));
  }

  // ───────────────── Application à l'écran ─────────────────
  function apply(t) {
    const visible = visibleSet(t);
    t.visible = visible;
    const hiddenIdx = t.cols.filter((c) => !visible.has(c.id)).map((c) => c.index + 1);
    const sel = `table[data-cols="${t.key}"]`;
    const rules = hiddenIdx.map(
      (i) =>
        `${sel} > thead > tr > :nth-child(${i}), ` +
        `${sel} > tbody > tr:not(.row-detail) > :not([colspan]):nth-child(${i}) { display: none !important; }`
    );
    t.styleEl.textContent = rules.join("\n");

    const shown = t.cols.filter((c) => visible.has(c.id)).length;
    // Cartes sur mobile : utile dès 4 colonnes affichées (les petits tableaux restent des tableaux).
    t.table.dataset.cards = shown >= 4 ? "1" : "0";
    markFirstColumn(t);
    decorateRows(t);
    updateButton(t);
    if (popover && popoverKey === t.key) renderPopover(t);
  }

  function markFirstColumn(t) {
    const first = t.cols.find((c) => t.visible.has(c.id));
    const idx = first ? first.index : -1;
    t.thead.querySelectorAll(":scope > tr > [data-first]").forEach((n) => n.removeAttribute("data-first"));
    const hr = t.thead.querySelector(":scope > tr");
    if (hr && hr.children[idx]) hr.children[idx].setAttribute("data-first", "");
  }

  /** Attributs posés sur les cellules : libellé (cartes mobiles), 1re colonne, info-bulle. */
  function decorateRows(t) {
    const labels = t.cols.map((c) => c.label);
    const firstIdx = (t.cols.find((c) => t.visible.has(c.id)) || {}).index;
    const titleIdx = (titleColumn(t) || {}).index;
    const rows = Array.from(t.tbody.children).filter(
      (tr) => tr.tagName === "TR" && !tr.classList.contains("row-detail")
    );
    rows.forEach((tr) => {
      const cells = Array.from(tr.children);
      if (cells.length === 1 && cells[0].hasAttribute("colspan")) return; // état vide
      cells.forEach((td, i) => {
        if (td.dataset.label !== labels[i]) td.dataset.label = labels[i] || "";
        if (i === firstIdx) td.setAttribute("data-first", ""); else td.removeAttribute("data-first");
        if (i === titleIdx) td.setAttribute("data-title", ""); else td.removeAttribute("data-title");
        if (!td.title && !td.querySelector("[title]")) {
          const txt = td.textContent.trim();
          if (txt.length > 26) td.title = txt; // texte coupé par « … » : lisible au survol
        }
      });
      if (drawerEnabled(t)) {
        if (!tr.hasAttribute("tabindex")) tr.setAttribute("tabindex", "0");
        tr.setAttribute("data-drawer", "");
      }
    });
  }

  // ───────────────── Bouton « Colonnes » ─────────────────
  function mountButton(t) {
    const panel = t.table.closest(".panel");
    // Plusieurs tableaux dans un même panneau (ex. vues du rapport de
    // consommation) : chaque zone [data-table-scope] a sa propre barre, et
    // « Colonnes » se place avant le menu « Exporter » de SA zone.
    const scope = t.table.closest("[data-table-scope]");
    // Menu « Exporter » (ou, avant sa création, boutons btn-…-csv / btn-…-pdf) : « Colonnes » se place juste avant.
    const anchor = scope
      ? scope.querySelector('.export-menu, [id^="btn-"][id$="-csv"]')
      : panel &&
        (panel.querySelector(".panel__header .export-menu") ||
          panel.querySelector('.panel__header [id^="btn-"][id$="-csv"], .panel__header [id^="btn-"][id$="-pdf"], [data-csv-table], [data-pdf-table]'));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-refresh col-tools__btn";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML =
      '<i class="bi bi-layout-three-columns" aria-hidden="true"></i>' +
      '<span class="col-tools__label">Colonnes</span><span class="col-tools__count"></span>';
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (popover && popoverKey === t.key) closePopover(true);
      else openPopover(t, btn);
    });
    if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(btn, anchor);
    else {
      const bar = t.table.closest(".panel__body") || t.table.parentElement;
      bar.insertBefore(btn, bar.firstChild);
    }
    t.btn = btn;
  }

  function updateButton(t) {
    if (!t.btn) return;
    const hideable = t.cols.filter((c) => c.hideable);
    const shown = hideable.filter((c) => t.visible.has(c.id)).length;
    const count = t.btn.querySelector(".col-tools__count");
    if (count) count.textContent = hideable.length ? `${shown}/${hideable.length}` : "";
    // Inutile sur un tableau vide ou très étroit (moins de 4 colonnes)
    t.btn.hidden = hideable.length < 4;
  }

  // ───────────────── Fenêtre « Colonnes » ─────────────────
  function ensurePopover() {
    if (popover) return popover;
    popover = document.createElement("div");
    popover.id = "col-popover";
    popover.className = "col-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Colonnes affichées");
    popover.hidden = true;
    popover.addEventListener("click", (e) => e.stopPropagation());
    document.body.appendChild(popover);
    document.addEventListener("click", () => closePopover());
    window.addEventListener("resize", () => popover && !popover.hidden && closePopover());
    // Défilement de la page : la bulle (fixe) suit son bouton ; elle se ferme si le bouton sort de l'écran.
    let scrollFrame = 0;
    window.addEventListener("scroll", (e) => {
      if (!popover || popover.hidden || isPhone() || popover.contains(e.target)) return;
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        const r = popoverAnchor.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) closePopover();
        else placePopover();
      });
    }, true);
    return popover;
  }

  function renderPopover(t) {
    const hideable = t.cols.filter((c) => c.hideable);
    const dens = document.body.classList.contains("density-compact") ? "compact" : "comfort";
    popover.innerHTML = `
      <div class="col-popover__head">
        <strong>Colonnes affichées</strong>
        <button type="button" class="col-popover__close" data-col-close aria-label="Fermer"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
      </div>
      <div class="col-popover__list">
        ${hideable
          .map(
            (c) => `<label class="col-popover__item">
              <input type="checkbox" data-col-id="${esc(c.id)}" ${t.visible.has(c.id) ? "checked" : ""} />
              <span>${esc(c.label)}</span></label>`
          )
          .join("")}
      </div>
      <div class="col-popover__actions">
        <button type="button" class="btn-link" data-col-action="default">Par défaut</button>
        <button type="button" class="btn-link" data-col-action="all">Tout afficher</button>
      </div>
      <div class="col-popover__density" role="group" aria-label="Densité des tableaux">
        <span>Densité</span>
        <button type="button" data-density="comfort" aria-pressed="${dens === "comfort"}">Confortable</button>
        <button type="button" data-density="compact" aria-pressed="${dens === "compact"}">Compact</button>
      </div>`;
  }

  /** Place la bulle sous son bouton, sans jamais dépasser de l'écran (ordinateur/tablette). */
  function placePopover() {
    if (!popover || !popoverAnchor) return;
    if (isPhone()) {
      popover.style.top = popover.style.left = popover.style.maxHeight = "";
      return;
    }
    const r = popoverAnchor.getBoundingClientRect();
    popover.style.maxHeight = `${Math.min(520, window.innerHeight - 16)}px`;
    popover.style.left = `${Math.round(Math.max(8, Math.min(r.right - 300, window.innerWidth - 308)))}px`;
    popover.style.top = "0px";
    const h = popover.offsetHeight; // hauteur réelle : on remonte la bulle si elle dépasse en bas
    popover.style.top = `${Math.round(Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8)))}px`;
  }

  function openPopover(t, btn) {
    ensurePopover();
    popoverKey = t.key;
    renderPopover(t);
    popover.hidden = false;
    Object.values(tables).forEach((x) => x.btn && x.btn.setAttribute("aria-expanded", String(x === t)));
    popoverAnchor = btn;
    placePopover();
    popover.querySelector("input, button")?.focus();
  }

  function closePopover(restoreFocus = false) {
    if (!popover || popover.hidden) return;
    popover.hidden = true;
    const t = tables[popoverKey];
    popoverKey = null;
    Object.values(tables).forEach((x) => x.btn && x.btn.setAttribute("aria-expanded", "false"));
    if (restoreFocus && t && t.btn) t.btn.focus();
  }

  function onPopoverEvent(e) {
    if (!popover || !popoverKey) return;
    const t = tables[popoverKey];
    if (e.target.closest("[data-col-close]")) return closePopover(true);
    const input = e.target.closest("input[data-col-id]");
    if (input && e.type === "change") {
      const visible = new Set(t.visible);
      if (input.checked) visible.add(input.dataset.colId); else visible.delete(input.dataset.colId);
      if (!t.cols.some((c) => c.hideable && visible.has(c.id))) { // au moins une colonne
        input.checked = true;
        notify("Gardez au moins une colonne affichée.", "warning");
        return;
      }
      savePref(t, visible);
      apply(t);
      return;
    }
    const action = e.target.closest("[data-col-action]");
    if (action && e.type === "click") {
      if (action.dataset.colAction === "default") {
        t.pref = null;
        try { localStorage.removeItem(PREF_PREFIX + t.key); } catch (_) { /* ignoré */ }
      } else {
        savePref(t, new Set(t.cols.map((c) => c.id)));
      }
      apply(t);
      return;
    }
    const dens = e.target.closest("[data-density]");
    if (dens && e.type === "click") {
      setDensity(dens.dataset.density);
      renderPopover(t);
    }
  }

  // ───────────────── Densité & taille de page ─────────────────
  function setDensity(mode) {
    document.body.classList.toggle("density-compact", mode === "compact");
    store.set(KEY_DENSITY, mode);
  }

  /** Taille de page choisie (25/50/100), sinon la valeur par défaut du tableau. */
  function pageSize(fallback) {
    const n = Number(store.get(KEY_PAGE_SIZE));
    return PAGE_SIZES.includes(n) ? n : fallback;
  }
  function setPageSize(n) {
    if (PAGE_SIZES.includes(n)) store.set(KEY_PAGE_SIZE, String(n));
  }

  // ───────────────── Détail d'une ligne ─────────────────
  function ensureDrawer() {
    if (drawerEl) return;
    drawerEl = document.createElement("div");
    drawerEl.className = "offcanvas row-drawer";
    drawerEl.id = "row-drawer";
    drawerEl.tabIndex = -1;
    drawerEl.setAttribute("aria-labelledby", "row-drawer-title");
    drawerEl.innerHTML = `
      <div class="offcanvas-header">
        <h5 class="offcanvas-title" id="row-drawer-title">Détail</h5>
        <div class="dropdown export-menu row-drawer__export" title="Exporter cette fiche (champs et détails)">
          ${exportMenuHtml("btn-refresh", "Exporter cette fiche")}
        </div>
        <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Fermer"></button>
      </div>
      <div class="offcanvas-body"><div class="row-drawer__actions" hidden></div><dl class="row-drawer__list"></dl><div class="row-drawer__details"></div></div>`;
    // Fiche : champs de la ligne + sous-tableaux, dans le format choisi.
    const FICHE_EXPORTS = { csv: exportFicheCsv, xlsx: exportFicheXlsx, pdf: exportFichePdf, docx: exportFicheDocx };
    drawerEl.addEventListener("click", (e) => {
      const item = e.target.closest("[data-export-format]");
      if (!item) return;
      closeExportMenu(item.closest(".export-menu"));
      FICHE_EXPORTS[item.dataset.exportFormat](collectFicheFromDrawer());
    });
    document.body.appendChild(drawerEl);
    drawerInstance = window.bootstrap ? window.bootstrap.Offcanvas.getOrCreateInstance(drawerEl) : null;
  }

  function openDrawer(t, tr) {
    ensureDrawer();
    if (!drawerInstance) return;
    const cells = Array.from(tr.children);
    const tc = titleColumn(t);
    const title = (tc && cells[tc.index] && cells[tc.index].textContent.trim()) || "Détail";
    drawerEl.querySelector("#row-drawer-title").textContent = title;
    const item = (c) => {
      const html = cells[c.index].innerHTML.trim();
      return `<div class="row-drawer__item"><dt>${esc(c.label)}</dt><dd>${html || "—"}</dd></div>`;
    };
    const cols = t.cols.filter((c) => c.hideable && cells[c.index]);
    const main = cols.filter((c) => t.visible.has(c.id));
    const extra = cols.filter((c) => !t.visible.has(c.id));
    drawerEl.querySelector(".row-drawer__list").innerHTML =
      main.map(item).join("") +
      (extra.length ? `<div class="row-drawer__sep" role="separator">Autres informations</div>` + extra.map(item).join("") : "");
    renderDrawerDetails(tr);
    // Dossier FormSolution (ligne avec uuid) : « Modifier le dossier » (dossier-edit.js, droit MANAGE_TASK_EDIT).
    if (typeof mountDossierEditButton === "function") {
      const rows = tr.parentElement && tr.parentElement.__rows;
      mountDossierEditButton(drawerEl, rows && rows[Number(tr.dataset.rowIdx)], title, () => drawerInstance.hide());
    }
    drawerEl.classList.toggle("offcanvas-bottom", isPhone());
    drawerEl.classList.toggle("offcanvas-end", !isPhone());
    drawerInstance.show();
  }

  // Listes déjà affichées par le détail propre au module (sous-tableau dédié).
  const MODULE_DETAIL_LISTS = new Set(["evenements", "facturelignes", "infos_motifs", "materiel"]);

  /**
   * Listes d'objets de la ligne (briefings, pièces…) qui ne tiennent pas dans une
   * cellule : chacune devient un sous-tableau du panneau, colonnes = tous ses champs.
   */
  function genericListSections(row) {
    return Object.keys(row)
      .filter((k) => !k.startsWith("_") && !MODULE_DETAIL_LISTS.has(k.toLowerCase()))
      .filter((k) => Array.isArray(row[k]) && row[k].some((x) => x && typeof x === "object"))
      .map((k) => {
        const items = row[k].filter((x) => x && typeof x === "object" && !Array.isArray(x));
        const cols = collectDynamicColumns(items, "liste");
        return { title: humanizeFieldKey(k), html: buildDetailTableHtml(items, cols, "liste", "Aucun élément") };
      });
  }

  /** Sous-tableau(x) de la ligne, construit à l'ouverture (Facturation, Caisse, Guérite, Voyage…). */
  function renderDrawerDetails(tr) {
    const holder = drawerEl.querySelector(".row-drawer__details");
    holder.innerHTML = "";
    const tbody = tr.parentElement;
    const opts = tbody && tbody.__detailOptions;
    const row = tbody && tbody.__rows && tbody.__rows[Number(tr.dataset.rowIdx)];
    if (!row) return;

    const sections = [];
    if (opts) {
      try {
        sections.push({ title: opts.drawerTitle || "Détails", html: getRowDetailHtml(opts, row) });
      } catch (e) { console.warn("Détail indisponible :", e.message); }
    }
    try { sections.push(...genericListSections(row)); } catch (e) { console.warn("Listes indisponibles :", e.message); }
    sections.forEach((s) => renderDrawerSection(holder, s.title, s.html));
  }

  function renderDrawerSection(holder, title, html) {
    const sec = document.createElement("details");
    sec.className = "row-drawer__section";
    sec.open = true;
    sec.innerHTML = `<summary><span class="row-drawer__section-name">${esc(title)}</span><span class="row-drawer__count"></span></summary>
      <div class="row-drawer__section-body">${html}</div>`;
    holder.appendChild(sec);
    const body = sec.querySelector(".row-drawer__section-body");

    // Titre déjà porté par le sous-tableau lui-même (ex. « MOTIFS ») : pas de doublon.
    body.querySelectorAll(".detail-title").forEach((el) => {
      if (norm(el.textContent) === norm(title)) el.remove();
    });
    // Sous-tableaux à dépliage (événements -> actions) : mêmes interactions que dans la page.
    body.querySelectorAll("tbody").forEach((tb) => { if (typeof bindMasterDetailToggle === "function") bindMasterDetailToggle(tb); });
    // Mobile : les lignes des sous-tableaux deviennent des cartes, comme les tableaux principaux.
    body.querySelectorAll("table.data-table").forEach((table) => {
      const labels = Array.from(table.querySelectorAll(":scope > thead th")).map((th) => th.textContent.trim());
      table.querySelectorAll(":scope > tbody > tr:not(.row-detail)").forEach((r) =>
        Array.from(r.children).forEach((td, i) => { td.dataset.label = labels[i] || ""; })
      );
      table.dataset.cards = labels.length >= 4 ? "1" : "0";
    });
    const n = Array.from(body.querySelectorAll("table > tbody > tr:not(.row-detail)"))
      .filter((r) => !r.closest(".row-detail") && !r.querySelector(".empty-state, .detail-empty")).length;
    sec.querySelector(".row-drawer__count").textContent = n ? String(n) : "";
  }

  function onRowActivate(e) {
    const tr = e.target.closest("tbody > tr");
    if (!tr) return;
    const t = Object.values(tables).find((x) => x.tbody === tr.parentElement);
    if (!t || !drawerEnabled(t)) return;
    if (tr.classList.contains("row-clickable") || tr.classList.contains("row-detail")) return; // dépliage existant
    if (tr.querySelector(":scope > td > .empty-state")) return;
    if (e.type === "keydown" && !(e.key === "Enter" && e.target === tr)) return;
    if (e.type === "click" && e.target.closest("a, button, input, select, textarea, label, .pdt-lens")) return;
    if (window.getSelection && String(window.getSelection()).length > 0) return; // sélection de texte
    openDrawer(t, tr);
  }

  // ───────────────── Enregistrement des tableaux ─────────────────
  function register(table) {
    const tbody = table.tBodies[0];
    if (!tbody || !tbody.id || table.closest(".modal, .row-detail, .offcanvas")) return;
    const key = tbody.id.replace(/^tbody-/, "");
    if (tables[key]) return;
    const t = {
      key, table, tbody, thead: table.tHead || table.createTHead(),
      cols: [], visible: new Set(), pref: loadPref(key), drawerBase: true
    };
    t.styleEl = document.createElement("style");
    t.styleEl.dataset.colsFor = key;
    document.head.appendChild(t.styleEl);
    table.dataset.cols = key;
    tables[key] = t;
    mountButton(t);

    // Appliqué tout de suite (microtâche du MutationObserver, avant l'affichage) : aucun
    // scintillement où toutes les colonnes apparaîtraient une image avant d'être masquées.
    const refresh = () => {
      t.cols = readColumns(t);
      t.drawerBase = t.cols.filter((c) => c.hideable).length >= MIN_TABLE_COLUMNS_FOR_DRAWER;
      apply(t);
    };
    // En-tête régénéré (nouvelles colonnes) ou lignes re-rendues (page, tri, recherche).
    new MutationObserver(refresh).observe(t.thead, { childList: true, subtree: true });
    new MutationObserver(() => { decorateRows(t); }).observe(t.tbody, { childList: true });
    t.tbody.addEventListener("click", onRowActivate);
    t.tbody.addEventListener("keydown", onRowActivate);
    refresh();
  }

  function init() {
    if (document.body.dataset.columnsInit) return;
    document.body.dataset.columnsInit = "1";
    setDensity(store.get(KEY_DENSITY) === "compact" ? "compact" : "comfort");
    document.querySelectorAll("table.data-table").forEach(register);
    ensurePopover();
    popover.addEventListener("click", onPopoverEvent);
    popover.addEventListener("change", onPopoverEvent);
    // Défauts dépendants de l'écran : recalculés au franchissement des seuils (si pas de choix perso).
    ["(min-width: 1536px)", "(min-width: 1200px)", "(min-width: 768px)"].forEach((q) =>
      window.matchMedia(q).addEventListener("change", () =>
        Object.values(tables).forEach((t) => !t.pref && apply(t))
      )
    );
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePopover(true); });
  }

  /**
   * Indices (dans `headers`) des colonnes actuellement AFFICHÉES du tableau `tbodyId`.
   * Sert de présélection aux exports ; `null` si le tableau n'est pas géré.
   */
  function visibleHeaderIndexes(tbodyId, headers) {
    const t = tables[String(tbodyId || "").replace(/^tbody-/, "")];
    if (!t || !t.cols.length) return null;
    const shown = new Set(t.cols.filter((c) => t.visible.has(c.id)).map((c) => norm(c.label)));
    const idx = [];
    headers.forEach((h, i) => { if (shown.has(norm(h))) idx.push(i); });
    return idx.length ? idx : null;
  }

  /** Colonnes de chaque tableau et celles affichées (utile pour contrôler les priorités). */
  function describe() {
    const out = {};
    Object.values(tables).forEach((t) => {
      out[t.key] = {
        all: t.cols.filter((c) => c.hideable).map((c) => c.label),
        shown: t.cols.filter((c) => c.hideable && t.visible.has(c.id)).map((c) => c.label)
      };
    });
    return out;
  }

  return { init, pageSize, setPageSize, visibleHeaderIndexes, describe, PAGE_SIZES };
})();
