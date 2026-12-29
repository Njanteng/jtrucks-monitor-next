/**
 * ══════════════════════════════════════════════════════════════════
 * Établissement des factures (onglet Facturation, panneau #panel-factures)
 * — reprise du module FormPublisher « JTrucks_facturation ».
 * ══════════════════════════════════════════════════════════════════
 * Serveur : /api/factures (lib/factures.ts), avec la session FormSolution de
 * l'utilisateur (droit STUDIO_DATASOURCE_EDIT pour écrire).
 *
 * Types : Globale (-G) et Avance (-A) facturent des lignes de jtrucks_facture
 * (réservées dès le brouillon) ; Solde (-S) reprend une avance émise et en
 * déduit le montant ; Avoir (-AV) et Pro-forma (-P) ont des lignes saisies.
 * Circuit : brouillon (modifiable) → « Émettre la facture » par son auteur
 * (définitif : numéro attribué, lignes marquées, PDF final).
 *
 * Calculs (comme le module) : montant = PU × quantité ; remise en % ou en
 * valeur ; net HT = montant − remise ; TVA 19,25 % si la ligne y est soumise ;
 * TTC = net HT + TVA. Avance : % ou valeur du TTC ; solde = TTC − avance.
 */

const FC_API = "/api/factures";
const FC_TVA = 0.1925;

const FC_TYPES = [
  { id: "Globale", label: "Globale", titre: "Facture globale", lignes: "table", hint: "Lignes à facturer du client (jtrucks_facture)" },
  { id: "Avance", label: "Avance", titre: "Facture d'avance", lignes: "table", hint: "Avance sur des lignes à facturer ; le solde se fera ensuite" },
  { id: "Solde", label: "Solde", titre: "Facture de solde", lignes: "avance", hint: "Solde d'une facture d'avance émise" },
  { id: "Avoir", label: "Avoir", titre: "Facture d'avoir", lignes: "saisie", hint: "Avoir sur une facture émise, lignes saisies" },
  { id: "Proforma", label: "Pro-forma", titre: "Facture pro-forma", lignes: "saisie", hint: "Devis, lignes saisies ; aucune ligne n'est marquée" }
];
const FC_TYPE = Object.fromEntries(FC_TYPES.map((t) => [t.id, t]));
const FC_MODES_PAIEMENT = ["Espèces", "Chèque", "Virement", "Autre"];

/** Personnalisation : [clé, libellé, coché par défaut]. Mêmes rubriques que le module. */
const FC_ENTETE = [
  ["reference_avec_precision", "Référence complète (avec le type, ex. /-G)", true],
  ["type", "Type de facture", true],
  ["code", "Code client", true],
  ["date_facturation", "Date de facturation", true],
  ["date_echeance", "Date d'échéance", true],
  ["numero_commande", "N° de commande", false],
  ["date_commande", "Date de commande", false],
  ["date_depart", "Date de départ", false],
  ["date_livraison", "Date de livraison", false],
  ["monnaie", "Monnaie", true],
  ["nom_client", "Nom du client", true],
  ["niu", "NIU", true],
  ["rccm", "RCCM", true],
  ["adresse", "Adresse", true],
  ["telephone", "Téléphone", true],
  ["email", "E-mail", false],
  ["bc_client", "Bon de commande client", true],
  ["dossier_client", "Dossier client", false],
  ["client_final", "Client final", false]
];
const FC_TOTAUX = [
  ["brut_ht", "Montant brut HT", true],
  ["remise", "Remise", true],
  ["net_ht", "Net HT", true],
  ["tva", "TVA 19,25 %", true],
  ["ttc", "Total TTC", true],
  ["avance", "Avance", true],
  ["solde", "Solde", true],
  ["poids", "Poids total", false],
  ["net_a_payer", "Net à payer", true]
];

const fcDay = (v) => rapportFrDate(String(v || "").slice(0, 10));
/** Colonnes du tableau du PDF : [clé, libellé, coché par défaut, valeur(ligne, n°, montants), numérique]. */
const FC_COLONNES = [
  ["numero_ordre", "N°", true, (l, i) => String(i + 1), false],
  ["reference_source", "Réf. source", false, (l) => l.infos.reference_source, false],
  ["numero_commande", "N° commande", false, (l) => l.infos.numero_commande, false],
  ["numero_bon_commande", "N° BC", false, (l) => l.infos.numero_bon_commande, false],
  ["immatriculation", "Immatriculation", true, (l) => l.infos.immatriculation, false],
  ["date_chargement", "Date chargement", true, (l) => fcDay(l.infos.date_chargement), false],
  ["lieu_chargement", "Lieu chargement", false, (l) => l.infos.lieu_chargement, false],
  ["date_livraison", "Date livraison", false, (l) => fcDay(l.infos.date_livraison), false],
  ["lieu_livraison", "Lieu livraison", false, (l) => l.infos.lieu_livraison, false],
  ["numero_bordereau_livraison", "N° bordereau", false, (l) => l.infos.numero_bordereau_livraison, false],
  ["description", "Description", true, (l) => l.description, false],
  ["marchandise", "Marchandise", false, (l) => l.infos.marchandise, false],
  ["references_colis", "Conteneur / colis", false, (l) => l.infos.references_colis, false],
  ["poids", "Poids", false, (l) => fcFmt(l.infos.poids, 2), true],
  ["unite", "Unité", true, (l) => l.unite, false],
  ["prix_unitaire", "Prix unitaire", true, (l) => fcFmt(l.prix_unitaire), true],
  ["quantite", "Quantité", true, (l) => fcFmt(l.quantite, 2), true],
  ["montant_ht", "Montant HT", true, (l, i, m) => fcFmt(m.ht), true],
  ["remise", "Remise", false, (l, i, m) => (m.remise ? fcFmt(m.remise) : ""), true],
  ["montant_net", "Net HT", false, (l, i, m) => fcFmt(m.net), true],
  ["taux_tva", "TVA", false, (l) => (l.tva ? "19,25 %" : "—"), true],
  ["montant_tva", "Montant TVA", true, (l, i, m) => fcFmt(m.tva), true],
  ["montant_ttc", "Montant TTC", true, (l, i, m) => fcFmt(m.ttc), true]
];
/** En « Affichage sur une ligne », seules ces colonnes ont un sens. */
const FC_COLONNES_UNE_LIGNE = ["numero_ordre", "description", "quantite", "montant_ht", "remise", "montant_net", "montant_tva", "montant_ttc"];

const FacturesState = {
  factures: [],
  refs: { clients: [], banques: [], unites: [], tables: {} },
  user: null,
  source: "",
  loading: null,
  loaded: false,
  error: "",
  filtre: "",
  editor: null,
  // Lignes libres de jtrucks_facture regroupées par client (GET /lignes sans client).
  resume: null,
  resumeLignes: [],
  resumeLoading: false,
  resumeError: "",
  resumeFiltre: "",
  // Colonnes affichées (choix mémorisé dans le navigateur) et menu « Colonnes » ouvert.
  cols: { lignes: null, liste: null },
  openPicker: null
};

/* ───────── Utilitaires ───────── */

function fcEl(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "checked" || k === "selected") el[k] = !!v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c === null || c === undefined || c === false) return;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  });
  return el;
}

/** Texte saisi → nombre (virgule et espaces acceptés), ou null. */
function fcParse(text) {
  if (typeof text === "number") return Number.isFinite(text) ? text : null;
  const s = String(text ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function fcFmt(n, digits = 0) {
  if (n === null || n === undefined || n === "" || Number.isNaN(Number(n))) return "";
  const d = digits && Number(n) % 1 === 0 ? 0 : digits;
  return formatNumber(Number(n), d) || "";
}

const fcRound = (n) => Math.round(n * 100) / 100;

/* ───────── Recherche sur tous les champs ───────── */

const fcNorm = (v) => (typeof stripAccents === "function" ? stripAccents(String(v ?? "")) : String(v ?? "")).toLowerCase();

/** Texte de recherche d'une liste de valeurs : nombres aussi formatés, dates aussi en JJ/MM/AAAA. */
function fcSearchText(values) {
  const out = [];
  for (const v of values) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") continue;
    if (typeof v === "object") {
      out.push(fcSearchText(Object.values(v)));
      continue;
    }
    if (typeof v === "number") {
      out.push(String(v), fcFmt(v, 2).replace(/\s/g, ""));
      continue;
    }
    const t = String(v);
    out.push(t);
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) out.push(rapportFrDate(t.slice(0, 10)));
  }
  return fcNorm(out.join(" | "));
}

/** Tous les mots de la recherche (sans accents, sans casse) doivent se trouver dans le texte. */
function fcMatches(text, query) {
  const words = fcNorm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fcNorm(text);
  return words.every((w) => hay.includes(w) || hay.replace(/\s/g, "").includes(w));
}

/* ───────── Colonnes affichées (choix mémorisé) ───────── */

const FC_COLS_KEYS = { lignes: "jtm:factures:cols-lignes:v1", liste: "jtm:factures:cols-liste:v1" };

/** Clés des colonnes affichées pour `kind`, dans l'ordre des définitions. */
function fcShownCols(kind, defs) {
  const s = FacturesState;
  if (!s.cols[kind]) {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(FC_COLS_KEYS[kind]) || "null");
    } catch (_) {
      saved = null;
    }
    s.cols[kind] = Array.isArray(saved) ? saved : null;
  }
  const keys = s.cols[kind];
  if (!keys) return defs.filter((d) => d.def).map((d) => d.key);
  return defs.map((d) => d.key).filter((k) => keys.includes(k));
}

function fcSetCols(kind, keys) {
  FacturesState.cols[kind] = keys;
  try {
    localStorage.setItem(FC_COLS_KEYS[kind], JSON.stringify(keys));
  } catch (_) {
    /* stockage indisponible : choix gardé pour la session */
  }
  FacturesState.openPicker = kind;
  renderFactures();
}

/** Bouton « Colonnes » et son menu (cases à cocher, Par défaut, Tout afficher). */
function fcColumnPicker(kind, defs) {
  const s = FacturesState;
  const shown = fcShownCols(kind, defs);
  const toggle = (key, on) => fcSetCols(kind, defs.map((d) => d.key).filter((k) => (k === key ? on : shown.includes(k))));
  const det = fcEl("details", {
    class: "fc-colpick",
    "data-kind": kind,
    open: s.openPicker === kind,
    ontoggle: (ev) => {
      if (ev.target.open) {
        s.openPicker = kind;
        fcPlacePicker(ev.target);
      } else {
        if (s.openPicker === kind) s.openPicker = null;
        if (ev.target._fcPanel) ev.target._fcPanel.remove();
      }
    }
  }, [
    fcEl("summary", { class: "btn-refresh fc-btn-sm", title: "Choisir les colonnes affichées" }, [fcEl("i", { class: "bi bi-layout-three-columns", "aria-hidden": "true" }), ` Colonnes (${shown.length}/${defs.length})`])
  ]);
  // Le menu est rattaché à <body> quand il s'ouvre (voir fcPlacePicker).
  det._fcPanel = fcEl("div", { class: "col-popover fc-colpick__panel", role: "dialog", "aria-label": "Colonnes affichées", "data-fc-portal": kind }, [
      fcEl("div", { class: "col-popover__head" }, fcEl("strong", { text: "Colonnes affichées" })),
      fcEl("div", { class: "col-popover__list" }, defs.map((d) => fcEl("label", { class: "col-popover__item" }, [
        fcEl("input", { type: "checkbox", checked: shown.includes(d.key), onchange: (ev) => toggle(d.key, ev.target.checked) }),
        d.label
      ]))),
      fcEl("div", { class: "col-popover__actions" }, [
        fcEl("button", { type: "button", class: "btn-link", onclick: () => fcSetCols(kind, defs.filter((d) => d.def).map((d) => d.key)) }, "Par défaut"),
        fcEl("button", { type: "button", class: "btn-link", onclick: () => fcSetCols(kind, defs.map((d) => d.key)) }, "Tout afficher")
      ])
  ]);
  return det;
}

/**
 * Le panneau masque ce qui déborde et l'onglet animé (transform) décale les
 * éléments en position fixe : le menu est donc rattaché à <body>, en position
 * fixe, calé sous le bouton (au-dessus s'il manque de place).
 */
function fcPlacePicker(details) {
  const panel = details._fcPanel;
  const btn = details.querySelector("summary");
  if (!panel || !btn || !details.isConnected) return;
  if (panel.parentElement !== document.body) {
    document.querySelectorAll("body > .fc-colpick__panel").forEach((p) => p.remove());
    document.body.append(panel);
  }
  if (window.matchMedia && window.matchMedia("(max-width: 767px)").matches) {
    panel.style.top = panel.style.left = "";
    return;
  }
  const r = btn.getBoundingClientRect();
  const w = 300;
  panel.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  const below = window.innerHeight - r.bottom - 12;
  if (below >= 240) {
    panel.style.top = `${r.bottom + 4}px`;
    panel.style.bottom = "auto";
    panel.style.maxHeight = `${Math.min(520, below)}px`;
  } else {
    panel.style.top = "auto";
    panel.style.bottom = `${window.innerHeight - r.top + 4}px`;
    panel.style.maxHeight = `${Math.min(520, r.top - 12)}px`;
  }
}

function fcClosePickers() {
  document.querySelectorAll("body > .fc-colpick__panel").forEach((p) => p.remove());
  if (!FacturesState.openPicker) return;
  FacturesState.openPicker = null;
  document.querySelectorAll(".fc-colpick[open]").forEach((d) => {
    d.open = false;
  });
}

function fcToday() {
  return rapportDateKey(new Date());
}

function fcAddDays(day, n) {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + (n || 0));
  return rapportDateKey(d);
}

/** Montant en lettres (francs CFA, sans décimales), comme le module. */
function fcEnLettres(value) {
  let n = Math.round(Math.abs(Number(value) || 0));
  if (n === 0) return "zéro";
  const units = ["", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
  const tens = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
  const under100 = (x) => {
    if (x < 20) return units[x];
    const t = Math.floor(x / 10);
    let u = x % 10;
    if (t === 7 || t === 9) u += 10;
    let word = tens[t];
    if (u === 0) return t === 8 ? "quatre-vingts" : word;
    if ((u === 1 || u === 11) && t !== 8 && t !== 9) return `${word} et ${units[u]}`;
    return `${word}-${units[u]}`;
  };
  const under1000 = (x) => {
    const h = Math.floor(x / 100);
    const r = x % 100;
    let s = "";
    if (h > 1) s = `${units[h]} cent${r === 0 ? "s" : ""}`;
    else if (h === 1) s = "cent";
    if (r) s += (s ? " " : "") + under100(r);
    return s;
  };
  const parts = [];
  const scales = [
    [1e9, "milliard", "milliards"],
    [1e6, "million", "millions"],
    [1e3, "mille", "mille"]
  ];
  for (const [size, one, many] of scales) {
    const q = Math.floor(n / size);
    if (!q) continue;
    if (size === 1e3) parts.push(q === 1 ? "mille" : `${under1000(q).replace(/cents$/, "cent").replace(/vingts$/, "vingt")} mille`);
    else parts.push(`${under1000(q)} ${q > 1 ? many : one}`);
    n %= size;
  }
  if (n) parts.push(under1000(n));
  return parts.join(" ");
}

/* ───────── Calculs (mêmes formules que lib/factures.ts) ───────── */

function fcMontants(l) {
  const pu = fcParse(l.prix_unitaire) ?? 0;
  const q = fcParse(l.quantite) ?? 0;
  const r = fcParse(l.remise) ?? 0;
  const ht = fcRound(pu * q);
  const remise = l.remise_mode === "pourcent" ? fcRound((ht * r) / 100) : l.remise_mode === "valeur" ? fcRound(r) : 0;
  const net = fcRound(ht - remise);
  const tva = l.tva ? fcRound(net * FC_TVA) : 0;
  return { ht, remise, net, tva, ttc: fcRound(net + tva) };
}

function fcTotaux(type, lignes, avance, solde) {
  const t = { brut_ht: 0, remise: 0, net_ht: 0, tva: 0, ttc: 0, poids: 0, avance: null, solde: null, net_a_payer: 0 };
  for (const l of lignes) {
    const m = fcMontants(l);
    t.brut_ht += m.ht;
    t.remise += m.remise;
    t.net_ht += m.net;
    t.tva += m.tva;
    t.poids += fcParse(l.infos && l.infos.poids) ?? 0;
  }
  for (const k of ["brut_ht", "remise", "net_ht", "tva", "poids"]) t[k] = fcRound(t[k]);
  t.ttc = fcRound(t.net_ht + t.tva);
  t.net_a_payer = t.ttc;
  if (type === "Avance" && avance) {
    const v = fcParse(avance.valeur) ?? 0;
    t.avance = fcRound(avance.mode === "pourcent" ? (t.ttc * v) / 100 : v);
    t.solde = fcRound(t.ttc - t.avance);
    t.net_a_payer = t.avance;
  } else if (type === "Solde" && solde) {
    t.avance = solde.avance_montant || 0;
    t.solde = fcRound(t.ttc - t.avance);
    t.net_a_payer = t.solde;
  }
  return t;
}

/* ───────── API ───────── */

async function fcApi(method, path = "", body) {
  const res = await fetch(FC_API + path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    /* corps vide */
  }
  if (res.status === 401) {
    handleAuthExpired();
    throw new Error("Session expirée : reconnectez-vous.");
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || `Erreur ${res.status}.`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function loadFactures(force = false) {
  const s = FacturesState;
  if (s.loading) return s.loading;
  if (s.loaded && !force) return Promise.resolve();
  s.error = "";
  s.loading = fcApi("GET")
    .then((data) => {
      s.factures = data.factures || [];
      s.refs = data.referentiels || s.refs;
      s.user = data.user;
      s.source = data.source || "";
      s.loaded = true;
    })
    .catch((e) => {
      s.error = e.message || "Chargement impossible.";
    })
    .finally(() => {
      s.loading = null;
      renderFactures();
    });
  renderFactures();
  fcLoadResume();
  return s.loading;
}

/** Résumé des lignes à facturer, relu après chaque enregistrement / émission / suppression. */
async function fcLoadResume() {
  const s = FacturesState;
  if (s.resumeLoading) return;
  s.resumeLoading = true;
  s.resumeError = "";
  renderFactures();
  try {
    const data = await fcApi("GET", "/lignes");
    s.resume = data.resume || [];
    // Texte de recherche calculé une fois par ligne (tous ses champs).
    s.resumeLignes = (data.lignes || []).map((r) => ({ groupe: r._groupe, q: fcSearchText(Object.entries(r).filter(([k]) => k !== "_groupe").map(([, v]) => v)) }));
  } catch (e) {
    s.resumeError = e.message || "Lecture des lignes à facturer impossible.";
  } finally {
    s.resumeLoading = false;
    renderFactures();
  }
}

function fcFactureClient(nom, filtre = "") {
  const e = FacturesState.editor;
  if (e && e.dirty && !(FC_TYPE[e.type].lignes === "table" && !e.client.nom) && !window.confirm("Abandonner la facture en cours ?")) return;
  if (!e || e.id || FC_TYPE[e.type].lignes !== "table") fcOpenEditor(fcNewEditor("Globale"));
  // La recherche qui a mené au client filtre aussi ses lignes.
  FacturesState.editor.lignesFiltre = filtre;
  fcSetClient(nom);
  document.getElementById("fc-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Tableau « Lignes à facturer par client » ; `compact` dans l'éditeur. */
function fcRenderResume(compact = false) {
  const s = FacturesState;
  if (s.resumeLoading && !s.resume) return fcEl("div", { class: "block-state" }, [fcEl("i", { class: "bi bi-arrow-repeat rj-spin", "aria-hidden": "true" }), " Lecture des lignes à facturer…"]);
  if (s.resumeError && !s.resume) return fcEl("div", { class: "rj-msg rj-msg--error" }, [s.resumeError, " ", fcEl("button", { type: "button", class: "btn-refresh fc-btn-sm", onclick: fcLoadResume }, "Réessayer")]);
  if (!s.resume) return null;
  const q = s.resumeFiltre.trim();
  // Recherche : nom / code du client, ou n'importe quel champ d'une de ses lignes.
  const hits = new Map();
  if (q) for (const l of s.resumeLignes) if (fcMatches(l.q, q)) hits.set(l.groupe, (hits.get(l.groupe) || 0) + 1);
  const rows = s.resume
    .map((g) => ({ g, parNom: !!q && fcMatches(fcNorm(`${g.nom} ${g.code}`), q), n: hits.get(g.cle) || 0 }))
    .filter((x) => !q || x.parNom || x.n > 0);
  const total = s.resume.reduce((a, g) => a + g.lignes, 0);
  const inconnues = s.resume.filter((g) => !g.connu).reduce((a, g) => a + g.lignes, 0);
  const trouvees = rows.reduce((a, x) => a + (x.parNom ? x.g.lignes : x.n), 0);
  const can = fcCanEdit();
  const body = rows.map(({ g, parNom, n }) => fcEl("tr", { class: g.connu ? null : "fc-row--off" }, [
    fcEl("td", {}, [fcEl("strong", { text: g.nom }), g.connu ? null : fcEl("div", { class: "rj-msg-inline", text: "Client absent de la table clients : à corriger dans jtrucks_facture" })]),
    fcEl("td", { class: "fc-ref", text: g.code || "—" }),
    fcEl("td", { class: "cell-num", text: q && !parNom ? `${n} / ${g.lignes}` : String(g.lignes) }),
    fcEl("td", { class: "cell-num", text: fcFmt(g.montant_ht) }),
    fcEl("td", { text: g.du ? (g.du === g.au ? rapportFrDate(g.du) : `${rapportFrDate(g.du)} → ${rapportFrDate(g.au)}`) : "" }),
    fcEl("td", {}, can && g.connu ? fcEl("button", { type: "button", class: "btn-refresh fc-btn-sm", title: q && !parNom ? "Ouvre la facture avec les lignes qui correspondent à la recherche" : null, onclick: () => fcFactureClient(g.nom, q && !parNom ? q : "") }, [fcEl("i", { class: "bi bi-receipt", "aria-hidden": "true" }), " Facturer"]) : null)
  ]));
  const inputId = compact ? "fc-resume-q-ed" : "fc-resume-q";
  return fcEl("div", { class: "fc-resume" }, [
    fcEl("div", { class: "rj-section__head" }, [
      fcEl("span", { class: "rj-section__title", text: compact ? "Choisir un client à facturer" : "Lignes à facturer par client" }),
      fcEl("span", { class: "rj-hint", text: q ? `${trouvees} ligne(s) trouvée(s) chez ${rows.length} client(s)` : `${total} ligne(s) non facturée(s) dans jtrucks_facture${inconnues ? `, dont ${inconnues} sans client reconnu` : ""}` })
    ]),
    fcEl("div", { class: "list-search fc-search" }, [fcEl("i", { class: "bi bi-search" }), fcEl("input", {
      type: "search",
      id: inputId,
      placeholder: "Rechercher dans tous les champs : client, immatriculation, référence, BC, date, lieu, marchandise…",
      "aria-label": "Rechercher dans les lignes à facturer",
      value: s.resumeFiltre,
      oninput: (ev) => {
        s.resumeFiltre = ev.target.value;
        fcRerenderKeepFocus(inputId);
      }
    })]),
    fcEl("div", { class: "data-table-wrap data-table-wrap--scroll fc-resume__box" }, fcEl("table", { class: "data-table" }, [
      fcEl("thead", {}, fcEl("tr", {}, ["Client", "Code", q ? "Lignes trouvées" : "Lignes", "Montant HT", "Chargements", ""].map((h, i) => fcEl("th", { class: i === 2 || i === 3 ? "cell-num" : null, text: h })))),
      fcEl("tbody", {}, body.length ? body : fcEl("tr", {}, fcEl("td", { colspan: 6, class: "rj-na-text", text: s.resume.length ? "Aucune ligne ne correspond à la recherche." : "Aucune ligne à facturer dans jtrucks_facture." })))
    ]))
  ]);
}

/** Redessine puis remet le focus (et le curseur en fin de texte) dans le champ `id`. */
function fcRerenderKeepFocus(id) {
  renderFactures();
  const el = document.getElementById(id);
  if (el) {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
}

/* ───────── Éditeur : état ───────── */

function fcDefaultPerso(type) {
  const flag = (list) => Object.fromEntries(list.map(([k, , on]) => [k, on]));
  const totaux = flag(FC_TOTAUX);
  if (type !== "Avance" && type !== "Solde") {
    totaux.avance = false;
    totaux.solde = false;
  }
  return {
    entete: flag(FC_ENTETE),
    totaux,
    // Lignes saisies (avoir, pro-forma) : pas d'immatriculation ni de date de chargement.
    colonnes: FC_COLONNES.filter((c) => c[2] && !(FC_TYPE[type] && FC_TYPE[type].lignes === "saisie" && ["immatriculation", "date_chargement"].includes(c[0]))).map((c) => c[0]),
    affichage: "lignes",
    description_globale: ""
  };
}

function fcEmptyInfos() {
  return {
    intitule: "",
    marquage: "",
    bc_client: "",
    dossier_client: "",
    client_final: "",
    numero_commande: "",
    date_commande: "",
    date_depart: "",
    date_livraison: "",
    delai_paiement: "30",
    mode_paiement: "Virement",
    banque: "",
    rib: "",
    monnaie: "FCFA"
  };
}

function fcEmptyClient() {
  return { nom: "", code: "", prospect: false, niu: "", rc: "", ville: "", bp: "", telephone: "", email: "", adresse: "" };
}

function fcManualLine() {
  return { identifiant: null, description: "", unite: "", prix_unitaire: "", quantite: "1", remise_mode: "aucune", remise: "", tva: true, infos: {}, selected: true };
}

/** Ligne du contenu enregistré → ligne de l'éditeur (nombres en texte). */
function fcEditLine(l, selected = true) {
  return {
    identifiant: l.identifiant,
    description: l.description || "",
    unite: l.unite || "",
    prix_unitaire: l.prix_unitaire === null || l.prix_unitaire === undefined ? "" : String(l.prix_unitaire),
    quantite: l.quantite === null || l.quantite === undefined ? "" : String(l.quantite),
    remise_mode: l.remise_mode || "aucune",
    remise: l.remise ? String(l.remise) : "",
    tva: !!l.tva,
    infos: l.infos || {},
    selected
  };
}

function fcNewEditor(type = "Globale", preset = {}) {
  return {
    id: null,
    type,
    statut: "BROUILLON",
    createdBy: FacturesState.user ? FacturesState.user.login : "",
    client: fcEmptyClient(),
    lignes: [],
    lignesLoaded: false,
    lignesLoading: false,
    lignesError: "",
    lignesFiltre: "",
    infos: fcEmptyInfos(),
    avance: { mode: "pourcent", valeur: "", versee: false, justificatif: "caisse", piece_caisse: "", check: null },
    soldeDe: null,
    avoir: { facture_initiale: "", motif: "" },
    perso: fcDefaultPerso(type),
    dirty: false,
    saving: false,
    confirming: false,
    emitting: false,
    ...preset
  };
}

function fcEditorFromFacture(f) {
  const c = f.contenu;
  const e = fcNewEditor(f.type, {
    id: f.id,
    statut: f.statut,
    createdBy: f.createdBy,
    client: { ...fcEmptyClient(), ...c.client },
    infos: { ...fcEmptyInfos(), ...c.infos, delai_paiement: String(c.infos.delai_paiement ?? "") },
    perso: { ...fcDefaultPerso(f.type), ...c.perso },
    soldeDe: c.solde ? c.solde.avance_id : null,
    avoir: c.avoir ? { ...c.avoir } : { facture_initiale: "", motif: "" }
  });
  if (c.avance) e.avance = { ...e.avance, ...c.avance, valeur: String(c.avance.valeur ?? ""), check: null };
  e.lignes = c.lignes.map((l) => fcEditLine(l, true));
  e.lignesLoaded = FC_TYPE[f.type].lignes !== "table";
  return e;
}

function fcCanEdit() {
  return !!(FacturesState.user && FacturesState.user.canEdit);
}

function fcFacture(id) {
  return FacturesState.factures.find((f) => f.id === id) || null;
}

/** Avances émises sans solde (émis ou en brouillon d'un autre que `exceptId`). */
function fcAvancesASolder(exceptId = null) {
  const all = FacturesState.factures;
  return all.filter((f) => f.type === "Avance" && f.statut === "EMISE" && !all.some((x) => x.type === "Solde" && x.id !== exceptId && x.contenu.solde && x.contenu.solde.avance_id === f.id));
}

function fcSelectedLines(e) {
  return e.lignes.filter((l) => l.selected);
}

/** Facture (forme de l'API) à partir de l'éditeur : sert à l'aperçu PDF. */
function fcEditorAsFacture(e) {
  const lignes = fcSelectedLines(e).map((l) => ({
    ...l,
    prix_unitaire: fcParse(l.prix_unitaire) ?? 0,
    quantite: fcParse(l.quantite) ?? 0,
    remise: fcParse(l.remise) ?? 0
  }));
  const solde = fcSoldeInfo(e);
  const avance = e.type === "Avance" ? { ...e.avance, valeur: fcParse(e.avance.valeur) ?? 0 } : null;
  return {
    id: e.id,
    reference: "",
    type: e.type,
    statut: "BROUILLON",
    contenu: {
      client: e.client,
      lignes,
      infos: { ...e.infos, delai_paiement: fcParse(e.infos.delai_paiement) ?? 0 },
      avance,
      solde,
      avoir: e.type === "Avoir" ? e.avoir : null,
      perso: e.perso,
      emission: null
    },
    totaux: fcTotaux(e.type, lignes, avance, solde),
    dateEcheance: "",
    emittedAt: null
  };
}

function fcSoldeInfo(e) {
  if (e.type !== "Solde" || !e.soldeDe) return null;
  const av = fcFacture(e.soldeDe);
  return av ? { avance_id: av.id, avance_reference: av.reference, avance_montant: av.totaux.avance || 0 } : null;
}

/** Corps envoyé au serveur (lib/factures.ts parseFactureInput). */
function fcPayload(e) {
  const num = (v) => fcParse(v) ?? 0;
  return {
    type: e.type,
    client: { ...e.client },
    lignes: e.type === "Solde" ? [] : fcSelectedLines(e).map((l) => ({
      identifiant: l.identifiant,
      description: l.description,
      unite: l.unite,
      prix_unitaire: num(l.prix_unitaire),
      quantite: num(l.quantite),
      remise_mode: l.remise_mode,
      remise: l.remise_mode === "aucune" ? 0 : num(l.remise),
      tva: !!l.tva
    })),
    infos: { ...e.infos, delai_paiement: num(e.infos.delai_paiement) },
    avance: e.type === "Avance" ? { mode: e.avance.mode, valeur: num(e.avance.valeur), versee: !!e.avance.versee, justificatif: e.avance.justificatif, piece_caisse: e.avance.piece_caisse } : null,
    soldeDe: e.type === "Solde" ? e.soldeDe : null,
    avoir: e.type === "Avoir" ? e.avoir : null,
    perso: e.perso
  };
}

/** Points bloquants avant l'enregistrement / l'émission. */
function fcErrors(e) {
  const err = [];
  const kind = FC_TYPE[e.type].lignes;
  if (kind === "avance") {
    if (!e.soldeDe) err.push("Choisissez la facture d'avance à solder.");
  } else {
    if (!e.client.nom) err.push("Choisissez le client.");
    else if (!e.client.prospect && !FacturesState.refs.clients.some((c) => c.nom === e.client.nom)) err.push(`Client inconnu : ${e.client.nom}.`);
    const sel = fcSelectedLines(e);
    if (!sel.length) err.push(kind === "table" ? "Cochez au moins une ligne à facturer." : "Saisissez au moins une ligne.");
    sel.forEach((l, i) => {
      const what = `Ligne ${i + 1}`;
      if (!String(l.description).trim()) err.push(`${what} : description obligatoire.`);
      const pu = fcParse(l.prix_unitaire);
      const q = fcParse(l.quantite);
      if (pu === null || pu < 0) err.push(`${what} : prix unitaire invalide.`);
      if (q === null || q < 0) err.push(`${what} : quantité invalide.`);
      if (l.remise_mode !== "aucune") {
        const r = fcParse(l.remise);
        if (r === null || r < 0 || (l.remise_mode === "pourcent" && r > 100)) err.push(`${what} : remise invalide.`);
        else if (l.remise_mode === "valeur" && pu !== null && q !== null && r > pu * q) err.push(`${what} : la remise dépasse le montant.`);
      }
    });
  }
  if (e.type === "Avance") {
    const v = fcParse(e.avance.valeur);
    if (v === null || v <= 0) err.push("Indiquez l'avance (pourcentage ou montant).");
    else if (e.avance.mode === "pourcent" && v > 100) err.push("L'avance ne peut pas dépasser 100 %.");
    else {
      const t = fcTotaux(e.type, fcEditorAsFacture(e).contenu.lignes, { ...e.avance }, null);
      if (t.avance > t.ttc) err.push("L'avance dépasse le montant TTC.");
    }
  }
  if (e.type === "Avoir") {
    if (!e.avoir.facture_initiale.trim()) err.push("Indiquez la référence de la facture initiale.");
    if (!e.avoir.motif.trim()) err.push("Indiquez le motif de l'avoir.");
  }
  if (e.infos.marquage && !/^[A-Za-z0-9]{1,3}$/.test(e.infos.marquage)) err.push("Marquage : 3 lettres ou chiffres au plus.");
  const d = fcParse(e.infos.delai_paiement);
  if (e.infos.delai_paiement !== "" && (d === null || d < 0 || d > 3650)) err.push("Délai de paiement : nombre de jours invalide.");
  return err;
}

/** Points à vérifier (n'empêchent rien). */
function fcWarnings(e) {
  const w = [];
  if (e.type === "Avance" && e.avance.versee && e.avance.justificatif === "caisse") {
    if (!e.avance.piece_caisse.trim()) w.push("Avance versée en caisse : le numéro de pièce de caisse sera exigé à l'émission.");
    else if (e.avance.check === false) w.push(`La pièce de caisse ${e.avance.piece_caisse} n'est pas un versement exécuté : l'émission sera refusée.`);
  }
  if (!e.client.code && e.type !== "Solde" && !e.client.prospect && e.client.nom) w.push("Ce client n'a pas de code : la facture ne pourra pas être numérotée.");
  if (e.infos.mode_paiement === "Virement" && !e.infos.rib) w.push("Paiement par virement : choisissez la banque (RIB).");
  return w;
}

/* ───────── Éditeur : actions ───────── */

function fcOpenEditor(editor) {
  FacturesState.editor = editor;
  renderFactures();
  if (FC_TYPE[editor.type].lignes === "table" && editor.client.nom) fcLoadLignes();
  document.getElementById("fc-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function fcCloseEditor() {
  const e = FacturesState.editor;
  if (e && e.dirty && !window.confirm("Fermer sans enregistrer les modifications ?")) return;
  FacturesState.editor = null;
  renderFactures();
}

function fcMarkDirty() {
  const e = FacturesState.editor;
  if (e) {
    e.dirty = true;
    e.confirming = false;
  }
}

/** Lignes de jtrucks_facture du client (libres + celles de ce brouillon). */
async function fcLoadLignes() {
  const e = FacturesState.editor;
  if (!e || FC_TYPE[e.type].lignes !== "table" || !e.client.nom) return;
  e.lignesLoading = true;
  e.lignesError = "";
  renderFactures();
  try {
    const q = new URLSearchParams({ client: e.client.nom, code: e.client.code || "" });
    if (e.id) q.set("facture", String(e.id));
    const data = await fcApi("GET", `/lignes?${q}`);
    if (FacturesState.editor !== e) return;
    const chosen = new Map(e.lignes.filter((l) => l.identifiant).map((l) => [l.identifiant, l]));
    e.lignes = (data.lignes || []).map((r) => {
      const prev = chosen.get(r.identifiant);
      if (prev) return { ...prev, raw: r, infos: prev.infos && Object.keys(prev.infos).length ? prev.infos : fcInfosOf(r) };
      return {
        identifiant: r.identifiant,
        description: r.description || [r.source, r.reference_source].filter(Boolean).join(" "),
        unite: r.unite || "",
        prix_unitaire: r.prix_unitaire === null || r.prix_unitaire === undefined ? "" : String(r.prix_unitaire),
        quantite: r.quantite === null || r.quantite === undefined ? "1" : String(r.quantite),
        remise_mode: "aucune",
        remise: "",
        tva: r.tva_ligne === true,
        infos: fcInfosOf(r),
        raw: r, // ligne complète de jtrucks_facture : recherche et colonnes (non envoyée)
        selected: false
      };
    });
    // Lignes de ce brouillon qui ne sont plus dans la table : gardées, signalées.
    for (const [id, l] of chosen) if (!e.lignes.some((x) => x.identifiant === id)) e.lignes.push({ ...l, missing: true });
    e.lignesLoaded = true;
  } catch (err) {
    e.lignesError = err.message || "Lecture des lignes impossible.";
  } finally {
    e.lignesLoading = false;
    renderFactures();
  }
}

/**
 * Colonnes du tableau des lignes de l'éditeur. Description, prix, quantité et
 * montant TTC sont toujours affichés ; les autres se choisissent (« Colonnes »).
 * `editable` : champ saisi ; sinon valeur lue dans jtrucks_facture.
 */
const fcInfo = (l, k) => (l.raw && l.raw[k] !== undefined && l.raw[k] !== null ? l.raw[k] : (l.infos || {})[k]);
const FC_LIGNE_COLS = [
  { key: "identifiant", label: "Identifiant", get: (l) => l.identifiant },
  { key: "source", label: "Source", get: (l) => fcInfo(l, "source") },
  { key: "reference_source", label: "Réf. source", def: true, get: (l) => fcInfo(l, "reference_source") },
  { key: "numero_commande", label: "N° commande", get: (l) => fcInfo(l, "numero_commande") },
  { key: "numero_bon_commande", label: "N° bon de commande", get: (l) => fcInfo(l, "numero_bon_commande") },
  { key: "date_chargement", label: "Date chargement", def: true, get: (l) => fcDay(fcInfo(l, "date_chargement")) },
  { key: "lieu_chargement", label: "Lieu chargement", def: true, get: (l) => fcInfo(l, "lieu_chargement") },
  { key: "date_livraison", label: "Date livraison", get: (l) => fcDay(fcInfo(l, "date_livraison")) },
  { key: "lieu_livraison", label: "Lieu livraison", def: true, get: (l) => fcInfo(l, "lieu_livraison") },
  { key: "marchandise", label: "Marchandise", get: (l) => fcInfo(l, "marchandise") },
  { key: "references_colis", label: "Conteneur / colis", get: (l) => fcInfo(l, "references_colis") },
  { key: "immatriculation", label: "Immatriculation", def: true, get: (l) => fcInfo(l, "immatriculation") },
  { key: "numero_bordereau_livraison", label: "N° bordereau", get: (l) => fcInfo(l, "numero_bordereau_livraison") },
  { key: "logisticien", label: "Logisticien", get: (l) => fcInfo(l, "logisticien") },
  { key: "commercial", label: "Commercial", get: (l) => fcInfo(l, "commercial") },
  { key: "client_final", label: "Client final", get: (l) => fcInfo(l, "client_final") },
  { key: "poids", label: "Poids", num: true, get: (l) => fcFmt(fcInfo(l, "poids"), 2) },
  { key: "unite", label: "Unité", def: true, editable: true },
  { key: "remise", label: "Remise", def: true, editable: true },
  { key: "tva", label: "TVA", def: true, editable: true }
];

const FC_INFO_FIELDS = ["source", "reference_source", "numero_commande", "numero_bon_commande", "date_chargement", "lieu_chargement", "date_livraison", "lieu_livraison", "marchandise", "references_colis", "immatriculation", "numero_bordereau_livraison", "logisticien", "commercial", "client_final", "poids"];
function fcInfosOf(r) {
  const o = {};
  for (const k of FC_INFO_FIELDS) if (r[k] !== null && r[k] !== undefined && r[k] !== "") o[k] = r[k];
  return o;
}

function fcSetClient(nom) {
  const e = FacturesState.editor;
  const c = FacturesState.refs.clients.find((x) => x.nom === nom);
  if (c) {
    e.client = { ...fcEmptyClient(), ...c, prospect: false };
    delete e.client.modePaiement;
    if (c.modePaiement && FC_MODES_PAIEMENT.includes(c.modePaiement)) e.infos.mode_paiement = c.modePaiement;
  } else {
    e.client = { ...fcEmptyClient(), nom, prospect: e.type === "Proforma" && e.client.prospect };
  }
  // Les lignes réservées par un brouillon déjà enregistré restent à lui : on repart des lignes du nouveau client.
  if (FC_TYPE[e.type].lignes === "table") {
    e.lignes = [];
    e.lignesLoaded = false;
  }
  fcMarkDirty();
  renderFactures();
  if (c && FC_TYPE[e.type].lignes === "table") fcLoadLignes();
}

function fcSetType(type) {
  const e = FacturesState.editor;
  if (!e || e.id || e.type === type) return;
  const keepClient = type !== "Solde" ? e.client : fcEmptyClient();
  const next = fcNewEditor(type, { client: keepClient, infos: e.infos });
  if (FC_TYPE[type].lignes === "saisie") next.lignes = [fcManualLine()];
  FacturesState.editor = next;
  next.dirty = true;
  renderFactures();
  if (FC_TYPE[type].lignes === "table" && keepClient.nom) fcLoadLignes();
}

function fcSetSoldeDe(id) {
  const e = FacturesState.editor;
  const av = fcFacture(id);
  e.soldeDe = av ? av.id : null;
  if (av) {
    e.client = { ...fcEmptyClient(), ...av.contenu.client };
    e.lignes = av.contenu.lignes.map((l) => fcEditLine(l, true));
    e.infos = { ...fcEmptyInfos(), ...av.contenu.infos, delai_paiement: String(av.contenu.infos.delai_paiement ?? "") };
    e.perso = { ...av.contenu.perso, totaux: { ...av.contenu.perso.totaux, avance: true, solde: true } };
  } else e.lignes = [];
  fcMarkDirty();
  renderFactures();
}

async function fcCheckPiece() {
  const e = FacturesState.editor;
  const piece = e.avance.piece_caisse.trim();
  if (!piece) return;
  e.avance.check = "…";
  renderFactures();
  try {
    const data = await fcApi("GET", `/caisse?piece=${encodeURIComponent(piece)}`);
    if (e.avance.piece_caisse.trim() === piece) e.avance.check = !!data.valide;
  } catch (err) {
    e.avance.check = null;
    notify(err.message || "Contrôle impossible.", "error");
  }
  renderFactures();
}

async function fcSave() {
  const e = FacturesState.editor;
  if (!e || e.saving) return false;
  const errors = fcErrors(e);
  if (errors.length) {
    notify("La facture est incomplète : voir les points à compléter.", "warning");
    return false;
  }
  e.saving = true;
  renderFactures();
  try {
    const data = e.id ? await fcApi("PUT", `/${e.id}`, fcPayload(e)) : await fcApi("POST", "", fcPayload(e));
    const f = data.facture;
    const i = FacturesState.factures.findIndex((x) => x.id === f.id);
    if (i >= 0) FacturesState.factures[i] = f;
    else FacturesState.factures.unshift(f);
    e.id = f.id;
    e.dirty = false;
    notify(`Brouillon n° ${f.id} enregistré.`, "success");
    fcLoadResume();
    return true;
  } catch (err) {
    notify(err.message || "Enregistrement impossible.", "error", { duration: 12000 });
    if (err.status === 409 && FC_TYPE[e.type].lignes === "table") fcLoadLignes();
    return false;
  } finally {
    e.saving = false;
    renderFactures();
  }
}

async function fcDelete(id) {
  const f = fcFacture(id);
  if (!f) return;
  const what = FC_TYPE[f.type].lignes === "table" ? " Ses lignes redeviendront facturables." : "";
  if (!window.confirm(`Supprimer le brouillon n° ${id} (${FC_TYPE[f.type].label}, ${f.client}) ?${what}`)) return;
  try {
    await fcApi("DELETE", `/${id}`);
    FacturesState.factures = FacturesState.factures.filter((x) => x.id !== id);
    if (FacturesState.editor && FacturesState.editor.id === id) FacturesState.editor = null;
    notify(`Brouillon n° ${id} supprimé.`, "success");
    fcLoadResume();
  } catch (err) {
    notify(err.message || "Suppression impossible.", "error", { duration: 12000 });
  }
  renderFactures();
}

function fcStartEmission() {
  const e = FacturesState.editor;
  if (!e) return;
  if (fcErrors(e).length) {
    notify("La facture est incomplète : voir les points à compléter.", "warning");
    return;
  }
  e.confirming = true;
  renderFactures();
  document.getElementById("btn-fc-confirmer")?.focus();
}

async function fcConfirmEmission() {
  const e = FacturesState.editor;
  if (!e || e.emitting) return;
  e.emitting = true;
  renderFactures();
  try {
    if ((e.dirty || !e.id) && !(await fcSave())) return;
    const data = await fcApi("POST", `/${e.id}/emettre`);
    const f = data.facture;
    const i = FacturesState.factures.findIndex((x) => x.id === f.id);
    if (i >= 0) FacturesState.factures[i] = f;
    notify(`Facture ${f.reference} émise.`, "success");
    FacturesState.editor = null;
    await generateFacturePdf(f, { final: true });
  } catch (err) {
    notify(err.message || "L'émission a échoué.", "error", { duration: 15000 });
    e.confirming = false;
  } finally {
    e.emitting = false;
    await loadFactures(true);
  }
}

/* ───────── Affichage : liste ───────── */

const fcWhen = (iso) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "");
/** Colonnes de la liste des factures (la colonne des actions est toujours là). */
const FC_LISTE_COLS = [
  { key: "reference", label: "Référence", def: true, cell: (f) => fcEl("td", { class: "fc-ref" }, f.reference ? f.reference : fcEl("span", { class: "rj-na-text", text: `Brouillon n° ${f.id}` })) },
  { key: "type", label: "Type", def: true, get: (f) => FC_TYPE[f.type].label },
  { key: "client", label: "Client", def: true, get: (f) => f.client },
  { key: "code_client", label: "Code client", get: (f) => f.codeClient },
  { key: "intitule", label: "Objet", get: (f) => f.contenu.infos.intitule },
  { key: "bc_client", label: "BC client", get: (f) => f.contenu.infos.bc_client },
  { key: "facture_liee", label: "Facture liée", get: (f) => f.factureLiee },
  { key: "nb_lignes", label: "Lignes", num: true, get: (f) => String(f.contenu.lignes.length) },
  { key: "brut_ht", label: "Brut HT", num: true, get: (f) => fcFmt(f.totaux.brut_ht) },
  { key: "remise", label: "Remise", num: true, get: (f) => (f.totaux.remise ? fcFmt(f.totaux.remise) : "") },
  { key: "net_ht", label: "Net HT", num: true, get: (f) => fcFmt(f.totaux.net_ht) },
  { key: "tva", label: "TVA", num: true, get: (f) => fcFmt(f.totaux.tva) },
  { key: "ttc", label: "Total TTC", num: true, def: true, get: (f) => fcFmt(f.totaux.ttc) },
  { key: "avance", label: "Avance", num: true, get: (f) => (f.totaux.avance === null ? "" : fcFmt(f.totaux.avance)) },
  { key: "net_a_payer", label: "Net à payer", num: true, def: true, get: (f) => fcFmt(f.totaux.net_a_payer) },
  { key: "date_echeance", label: "Échéance", get: (f) => (f.dateEcheance ? rapportFrDate(f.dateEcheance) : "") },
  { key: "statut", label: "Statut", def: true, cell: (f) => fcEl("td", {}, fcBadge(f)) },
  { key: "par", label: "Par", def: true, get: (f) => (f.statut === "EMISE" ? `${f.emittedBy}${f.emittedAt ? `, ${fcWhen(f.emittedAt)}` : ""}` : `${f.createdBy}${f.createdAt ? `, ${fcWhen(f.createdAt)}` : ""}`) },
  { key: "cree", label: "Créée", get: (f) => `${f.createdBy}${f.createdAt ? `, ${fcWhen(f.createdAt)}` : ""}` },
  { key: "emise", label: "Émise", get: (f) => (f.emittedBy ? `${f.emittedBy}${f.emittedAt ? `, ${fcWhen(f.emittedAt)}` : ""}` : "") }
];

/** Texte de recherche d'une facture : en-tête, client, informations, totaux et toutes ses lignes. */
function fcFactureSearchText(f) {
  const c = f.contenu;
  return fcSearchText([
    f.reference, `brouillon n° ${f.id}`, f.type, FC_TYPE[f.type].label, f.statut === "EMISE" ? "émise" : "brouillon",
    f.client, f.codeClient, f.factureLiee, f.createdBy, f.emittedBy, fcWhen(f.createdAt), fcWhen(f.emittedAt), f.dateEcheance,
    f.totaux, c.client, c.infos, c.avoir, c.solde && c.solde.avance_reference, c.avance && c.avance.piece_caisse,
    ...c.lignes.map((l) => [l.identifiant, l.description, l.unite, l.prix_unitaire, l.quantite, l.infos])
  ]);
}

function fcBadge(f) {
  return f.statut === "EMISE" ? fcEl("span", { class: "fc-badge fc-badge--emise", text: "Émise" }) : fcEl("span", { class: "fc-badge fc-badge--brouillon", text: "Brouillon" });
}

function fcRenderList() {
  const s = FacturesState;
  const q = s.filtre.trim();
  const rows = q ? s.factures.filter((f) => fcMatches(fcFactureSearchText(f), q)) : s.factures;
  const me = s.user ? s.user.login : "";
  const shown = new Set(fcShownCols("liste", FC_LISTE_COLS));
  const cols = FC_LISTE_COLS.filter((c) => shown.has(c.key));
  const btn = (label, icon, onclick, extra = {}) => fcEl("button", { type: "button", class: "btn-refresh fc-btn-sm", onclick, ...extra }, [fcEl("i", { class: `bi ${icon}`, "aria-hidden": "true" }), ` ${label}`]);
  const body = rows.map((f) => {
    const actions = [];
    const mine = f.createdBy === me;
    if (f.statut === "BROUILLON") {
      if (mine && fcCanEdit()) actions.push(btn("Ouvrir", "bi-pencil", () => fcOpenEditor(fcEditorFromFacture(f))));
      actions.push(btn("Aperçu", "bi-file-earmark-pdf", () => generateFacturePdf(f, { final: false })));
      if (mine && fcCanEdit()) actions.push(btn("Supprimer", "bi-trash", () => fcDelete(f.id), { class: "btn-refresh fc-btn-sm rj-btn-danger" }));
    } else {
      actions.push(btn("PDF", "bi-file-earmark-pdf", () => generateFacturePdf(f, { final: true })));
      if (fcCanEdit() && f.type === "Avance" && fcAvancesASolder().some((a) => a.id === f.id)) {
        actions.push(btn("Établir le solde", "bi-check2-square", () => {
          fcOpenEditor(fcNewEditor("Solde"));
          fcSetSoldeDe(f.id);
        }));
      }
      if (fcCanEdit() && f.type !== "Avoir" && f.type !== "Proforma") {
        actions.push(btn("Avoir", "bi-arrow-counterclockwise", () => {
          const e = fcNewEditor("Avoir", { avoir: { facture_initiale: f.reference, motif: "" } });
          e.lignes = [fcManualLine()];
          fcOpenEditor(e);
          fcSetClient(f.contenu.client.nom);
        }));
      }
    }
    return fcEl("tr", {}, [
      ...cols.map((c) => (c.cell ? c.cell(f) : fcEl("td", { class: c.num ? "cell-num" : null, text: c.get(f) ?? "" }))),
      fcEl("td", {}, fcEl("div", { class: "fc-actions" }, actions))
    ]);
  });
  return fcEl("div", {}, [
    fcEl("div", { class: "fc-toolbar" }, [
      fcEl("div", { class: "list-search fc-search" }, [fcEl("i", { class: "bi bi-search" }), fcEl("input", {
        type: "search",
        id: "fc-list-q",
        placeholder: "Rechercher dans tous les champs : référence, client, objet, BC, montant, ligne, immatriculation…",
        "aria-label": "Rechercher une facture",
        value: s.filtre,
        oninput: (ev) => {
          s.filtre = ev.target.value;
          fcRenderListOnly();
        }
      })]),
      q ? fcEl("span", { class: "rj-hint", text: `${rows.length} / ${s.factures.length}` }) : null,
      fcColumnPicker("liste", FC_LISTE_COLS)
    ]),
    fcEl("div", { class: "data-table-wrap data-table-wrap--scroll", id: "fc-list-box" }, fcEl("table", { class: "data-table" }, [
      fcEl("thead", {}, fcEl("tr", {}, [...cols.map((c) => fcEl("th", { class: c.num ? "cell-num" : null, text: c.label })), fcEl("th", {})])),
      fcEl("tbody", {}, body.length ? body : fcEl("tr", {}, fcEl("td", { colspan: cols.length + 1, class: "rj-na-text", text: s.factures.length ? "Aucune facture ne correspond." : "Aucune facture établie dans le Monitor pour l'instant." })))
    ]))
  ]);
}

function fcRenderListOnly() {
  const box = document.getElementById("fc-list");
  if (box) box.replaceChildren(fcRenderList());
  const input = document.getElementById("fc-list-q");
  if (input) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

/* ───────── Affichage : éditeur ───────── */

function fcField(label, control, { wide = false, hint = "" } = {}) {
  return fcEl("label", { class: `fc-field${wide ? " fc-field--wide" : ""}` }, [fcEl("span", { class: "fc-field__label", text: label }), control, hint ? fcEl("span", { class: "fc-field__hint", text: hint }) : null]);
}

function fcText(obj, key, attrs = {}) {
  return fcEl("input", {
    type: "text",
    class: "rj-input rj-input--text",
    value: obj[key] ?? "",
    oninput: (ev) => {
      obj[key] = ev.target.value;
      fcMarkDirty();
      fcRefreshComputed();
    },
    ...attrs
  });
}

function fcSelect(value, options, onchange, attrs = {}) {
  return fcEl("select", { class: "rj-input rj-input--select", onchange: (ev) => onchange(ev.target.value), ...attrs }, options.map(([v, l]) => fcEl("option", { value: v, selected: v === value, text: l })));
}

function fcCheck(label, checked, onchange, attrs = {}) {
  return fcEl("label", { class: "fc-check" }, [fcEl("input", { type: "checkbox", checked, onchange: (ev) => onchange(ev.target.checked), ...attrs }), ` ${label}`]);
}

function fcSection(title, children, extra = null) {
  return fcEl("div", { class: "rj-section fc-section" }, [fcEl("div", { class: "rj-section__head" }, [fcEl("span", { class: "rj-section__title", text: title }), extra]), ...children]);
}

function fcRenderTypeClient(e) {
  const locked = !!e.id;
  const types = fcEl("div", { class: "fc-chips", role: "radiogroup", "aria-label": "Type de facture" }, FC_TYPES.map((t) =>
    fcEl("button", { type: "button", class: `fc-chip${e.type === t.id ? " active" : ""}`, role: "radio", "aria-checked": e.type === t.id ? "true" : "false", disabled: locked && e.type !== t.id, title: t.hint, onclick: () => fcSetType(t.id) }, t.label)
  ));
  const kids = [types, fcEl("p", { class: "rj-hint", text: FC_TYPE[e.type].hint + (locked ? " — le type d'un brouillon enregistré ne change plus." : "") })];

  if (e.type === "Solde") {
    const avances = fcAvancesASolder(e.id);
    const current = e.soldeDe && !avances.some((a) => a.id === e.soldeDe) ? [fcFacture(e.soldeDe)].filter(Boolean) : [];
    kids.push(fcEl("div", { class: "fc-form" }, [
      fcField("Facture d'avance à solder", fcSelect(e.soldeDe ? String(e.soldeDe) : "", [["", avances.length ? "— Choisir —" : "Aucune avance émise à solder"], ...[...current, ...avances].map((a) => [String(a.id), `${a.reference} — ${a.client} — avance ${fcFmt(a.totaux.avance)} sur ${fcFmt(a.totaux.ttc)}`])], (v) => fcSetSoldeDe(v ? Number(v) : null), { disabled: locked }), { wide: true })
    ]));
    return fcSection("Type et client", kids);
  }

  const listId = "fc-clients-list";
  const clientInput = fcEl("input", {
    type: "text",
    class: "rj-input rj-input--text",
    list: listId,
    value: e.client.nom,
    placeholder: e.client.prospect ? "Nom du prospect" : "Rechercher un client…",
    "aria-label": "Client",
    onchange: (ev) => fcSetClient(ev.target.value.trim())
  });
  const datalist = fcEl("datalist", { id: listId }, FacturesState.refs.clients.map((c) => fcEl("option", { value: c.nom, text: c.code ? `${c.code}` : "" })));
  const form = [fcField("Client", fcEl("div", {}, [clientInput, datalist]), { wide: true, hint: e.client.code ? `Code client : ${e.client.code}` : "" })];
  if (e.type === "Proforma") {
    form.push(fcEl("div", { class: "fc-field fc-field--wide" }, fcCheck("Nouveau prospect (absent de la table clients ; numéroté sur « Clients Divers »)", e.client.prospect, (v) => {
      e.client.prospect = v;
      fcMarkDirty();
      renderFactures();
    })));
  }
  if (e.type === "Avoir") {
    const refs = FacturesState.factures.filter((f) => f.statut === "EMISE" && f.type !== "Proforma" && f.type !== "Avoir" && (!e.client.nom || f.client === e.client.nom)).map((f) => f.reference);
    form.push(fcField("Référence de la facture initiale", fcEl("div", {}, [fcText(e.avoir, "facture_initiale", { list: "fc-refs-list", maxlength: 30, placeholder: "ex. 004/26/GUI/-G" }), fcEl("datalist", { id: "fc-refs-list" }, refs.map((r) => fcEl("option", { value: r })))]), { hint: "Facture émise par le Monitor ou par FormSolution" }));
    form.push(fcField("Motif de l'avoir", fcEl("textarea", { class: "rj-input rj-textarea", rows: 2, maxlength: 1000, oninput: (ev) => { e.avoir.motif = ev.target.value; fcMarkDirty(); fcRefreshComputed(); } }, e.avoir.motif), { wide: true }));
  }
  kids.push(fcEl("div", { class: "fc-form" }, form));
  return fcSection("Type et client", kids);
}

function fcLineInputs(l, editable) {
  const unites = FacturesState.refs.unites;
  const dis = !editable || !l.selected;
  const num = (key, label) => fcEl("input", { type: "text", inputmode: "decimal", class: "rj-input fc-num", value: l[key], disabled: dis, "aria-label": label, oninput: (ev) => { l[key] = ev.target.value; fcMarkDirty(); fcRefreshComputed(); } });
  return {
    description: fcEl("input", { type: "text", class: "rj-input rj-input--text fc-desc", value: l.description, maxlength: 500, disabled: dis, "aria-label": "Description", oninput: (ev) => { l.description = ev.target.value; fcMarkDirty(); fcRefreshComputed(); } }),
    unite: fcEl("input", { type: "text", class: "rj-input fc-unite", list: "fc-unites-list", value: l.unite, maxlength: 30, disabled: dis, "aria-label": "Unité", oninput: (ev) => { l.unite = ev.target.value; fcMarkDirty(); } }),
    pu: num("prix_unitaire", "Prix unitaire"),
    qte: num("quantite", "Quantité"),
    remise: fcEl("div", { class: "fc-remise" }, [
      fcSelect(l.remise_mode, [["aucune", "—"], ["pourcent", "%"], ["valeur", "Valeur"]], (v) => { l.remise_mode = v; fcMarkDirty(); renderFactures(); }, { disabled: dis, "aria-label": "Type de remise" }),
      l.remise_mode !== "aucune" ? num("remise", "Remise") : null
    ]),
    tva: fcEl("input", { type: "checkbox", checked: l.tva, disabled: dis, "aria-label": "Soumise à la TVA", onchange: (ev) => { l.tva = ev.target.checked; fcMarkDirty(); fcRefreshComputed(); } }),
    unitesList: unites.length ? fcEl("datalist", { id: "fc-unites-list" }, unites.map((u) => fcEl("option", { value: u }))) : null
  };
}

function fcRenderLignes(e) {
  const kind = FC_TYPE[e.type].lignes;
  const editable = kind !== "avance";
  if (kind === "table") {
    if (!e.client.nom) return fcSection("Lignes à facturer", [fcEl("p", { class: "rj-hint", text: "Choisissez le client ci-dessus ou dans ce tableau : ses lignes non facturées de jtrucks_facture s'afficheront ici." }), fcRenderResume(true)]);
    if (e.lignesLoading) return fcSection("Lignes à facturer", [fcEl("div", { class: "block-state" }, [fcEl("i", { class: "bi bi-arrow-repeat rj-spin", "aria-hidden": "true" }), " Lecture des lignes du client…"])]);
    if (e.lignesError) return fcSection("Lignes à facturer", [fcEl("div", { class: "rj-msg rj-msg--error", text: e.lignesError }), fcEl("button", { type: "button", class: "btn-refresh", onclick: fcLoadLignes }, "Réessayer")]);
  }
  // Colonnes : celles de jtrucks_facture n'existent pas pour des lignes saisies.
  const defs = kind === "saisie" ? FC_LIGNE_COLS.filter((c) => c.editable) : FC_LIGNE_COLS;
  const shown = new Set(fcShownCols("lignes", FC_LIGNE_COLS));
  const infoCols = defs.filter((c) => !c.editable && shown.has(c.key));
  const has = (k) => shown.has(k);

  // Recherche sur tous les champs (saisis et lus dans jtrucks_facture).
  const q = e.lignesFiltre.trim();
  const textOf = (l) => fcSearchText([l.identifiant, l.description, l.unite, fcParse(l.prix_unitaire), fcParse(l.quantite), fcMontants(l).ttc, l.raw || l.infos]);
  const visible = q ? e.lignes.filter((l) => fcMatches(textOf(l), q)) : e.lignes;
  const hiddenSel = e.lignes.filter((l) => l.selected && !visible.includes(l)).length;
  const allSel = kind === "table" && visible.length > 0 && visible.every((l) => l.selected || l.missing);

  const head = fcEl("tr", {}, [
    kind === "table" ? fcEl("th", {}, fcEl("input", { type: "checkbox", checked: allSel, "aria-label": q ? "Cocher les lignes trouvées" : "Tout cocher", onchange: (ev) => { visible.forEach((l) => { if (!l.missing) l.selected = ev.target.checked; }); fcMarkDirty(); renderFactures(); } })) : fcEl("th", { text: "N°" }),
    ...infoCols.map((c) => fcEl("th", { class: c.num ? "cell-num" : null, text: c.label })),
    fcEl("th", { text: "Description" }),
    has("unite") ? fcEl("th", { text: "Unité" }) : null,
    fcEl("th", { class: "cell-num", text: "Prix unitaire" }),
    fcEl("th", { class: "cell-num", text: "Quantité" }),
    has("remise") ? fcEl("th", { text: "Remise" }) : null,
    has("tva") ? fcEl("th", { text: "TVA" }) : null,
    fcEl("th", { class: "cell-num", text: "Montant TTC" }),
    kind === "saisie" ? fcEl("th", {}) : null
  ]);
  const ncols = head.children.length;
  let datalist = null;
  const rows = visible.map((l, i) => {
    const inp = fcLineInputs(l, editable);
    datalist = datalist || inp.unitesList;
    const m = fcMontants(l);
    return fcEl("tr", { class: l.selected ? "fc-row--on" : "fc-row--off" }, [
      kind === "table"
        ? fcEl("td", {}, [
            fcEl("input", { type: "checkbox", checked: l.selected, disabled: l.missing, "aria-label": `Facturer la ligne ${l.identifiant}`, onchange: (ev) => { l.selected = ev.target.checked; fcMarkDirty(); renderFactures(); } }),
            l.missing ? fcEl("div", { class: "rj-msg-inline", text: "Absente de jtrucks_facture" }) : null
          ])
        : fcEl("td", { text: String(e.lignes.indexOf(l) + 1) }),
      ...infoCols.map((c) => fcEl("td", { class: c.num ? "cell-num" : "fc-info", text: c.get(l) ?? "" })),
      fcEl("td", {}, inp.description),
      has("unite") ? fcEl("td", {}, inp.unite) : null,
      fcEl("td", { class: "cell-num" }, inp.pu),
      fcEl("td", { class: "cell-num" }, inp.qte),
      has("remise") ? fcEl("td", {}, inp.remise) : null,
      has("tva") ? fcEl("td", { class: "fc-center" }, inp.tva) : null,
      fcEl("td", { class: "cell-num rj-total", "data-fc-ligne": String(e.lignes.indexOf(l)), text: l.selected ? fcFmt(m.ttc) : "" }),
      kind === "saisie"
        ? fcEl("td", {}, fcEl("button", { type: "button", class: "btn-refresh rj-btn-icon", title: "Retirer la ligne", "aria-label": "Retirer la ligne", disabled: e.lignes.length <= 1, onclick: () => { e.lignes.splice(e.lignes.indexOf(l), 1); fcMarkDirty(); renderFactures(); } }, fcEl("i", { class: "bi bi-x-lg", "aria-hidden": "true" })))
        : null
    ]);
  });
  const toolbar = fcEl("div", { class: "fc-toolbar" }, [
    e.lignes.length > 1 || q
      ? fcEl("div", { class: "list-search fc-search" }, [fcEl("i", { class: "bi bi-search" }), fcEl("input", {
          type: "search",
          id: "fc-lignes-q",
          placeholder: "Rechercher dans tous les champs des lignes…",
          "aria-label": "Rechercher dans les lignes",
          value: e.lignesFiltre,
          oninput: (ev) => {
            e.lignesFiltre = ev.target.value;
            fcRerenderKeepFocus("fc-lignes-q");
          }
        })])
      : fcEl("div", { class: "fc-toolbar__fill" }),
    fcColumnPicker("lignes", defs)
  ]);
  const nSel = fcSelectedLines(e).length;
  const extra = kind === "table"
    ? fcEl("span", { class: "rj-hint", text: `${nSel} ligne(s) cochée(s) sur ${e.lignes.length}${q ? ` · ${visible.length} trouvée(s)` : ""}${hiddenSel ? ` · ${hiddenSel} cochée(s) hors recherche` : ""}` })
    : kind === "saisie"
      ? fcEl("button", { type: "button", class: "btn-refresh", onclick: () => { e.lignes.push(fcManualLine()); fcMarkDirty(); renderFactures(); } }, [fcEl("i", { class: "bi bi-plus-lg", "aria-hidden": "true" }), " Ajouter une ligne"])
      : null;
  const title = kind === "avance" ? "Lignes de l'avance (reprises telles quelles)" : kind === "table" ? "Lignes à facturer" : "Lignes";
  const empty = q ? "Aucune ligne ne correspond à la recherche." : kind === "table" ? "Aucune ligne à facturer pour ce client dans jtrucks_facture." : "Aucune ligne.";
  return fcSection(title, [
    toolbar,
    fcEl("div", { class: "data-table-wrap data-table-wrap--scroll fc-lines" }, fcEl("table", { class: "data-table rj-grid fc-lines__table" }, [
      fcEl("thead", {}, head),
      fcEl("tbody", {}, rows.length ? rows : fcEl("tr", {}, fcEl("td", { colspan: ncols, class: "rj-na-text", text: empty })))
    ])),
    datalist
  ], extra);
}

function fcRenderInfos(e) {
  const i = e.infos;
  const banques = FacturesState.refs.banques;
  const c = e.client;
  const locked = e.type === "Solde";
  const coord = (label, key, max) => fcField(label, fcText(c, key, { maxlength: max, disabled: locked }));
  return fcSection("Informations de la facture", [
    fcEl("div", { class: "fc-form" }, [
      fcField("Intitulé (objet)", fcText(i, "intitule", { maxlength: 300, placeholder: "ex. Transport de conteneurs Douala – Yaoundé" }), { wide: true }),
      fcField("Marquage", fcText(i, "marquage", { maxlength: 3, placeholder: "ex. A" }), { hint: "Ajouté au numéro (facture ajustée)" }),
      fcField("Bon de commande client", fcText(i, "bc_client", { maxlength: 50 })),
      fcField("Dossier client", fcText(i, "dossier_client", { maxlength: 50 })),
      fcField("Client final", fcText(i, "client_final", { maxlength: 100 })),
      fcField("N° de commande", fcText(i, "numero_commande", { maxlength: 50 })),
      fcField("Date de commande", fcText(i, "date_commande", { type: "date" })),
      fcField("Date de départ", fcText(i, "date_depart", { type: "date" })),
      fcField("Date de livraison", fcText(i, "date_livraison", { type: "date" })),
      fcField("Délai de paiement (jours)", fcText(i, "delai_paiement", { inputmode: "numeric", maxlength: 4 }), { hint: "Échéance = date d'émission + délai" }),
      fcField("Mode de paiement", fcSelect(i.mode_paiement, FC_MODES_PAIEMENT.map((m) => [m, m]), (v) => { i.mode_paiement = v; fcMarkDirty(); fcRefreshComputed(); })),
      fcField("Banque", fcSelect(i.banque, [["", "—"], ...banques.map((b) => [b.banque, b.banque])], (v) => {
        i.banque = v;
        const b = banques.find((x) => x.banque === v);
        i.rib = b ? b.rib : "";
        fcMarkDirty();
        renderFactures();
      })),
      fcField("RIB", fcText(i, "rib", { maxlength: 100 }), { wide: true })
    ]),
    fcEl("details", { class: "fc-details" }, [
      fcEl("summary", { text: "Coordonnées du client sur la facture (complétez-les si besoin)" }),
      fcEl("div", { class: "fc-form" }, [coord("NIU", "niu", 50), coord("RCCM", "rc", 50), coord("Adresse", "adresse", 200), coord("Ville", "ville", 100), coord("BP", "bp", 50), coord("Téléphone", "telephone", 50), coord("E-mail", "email", 100)])
    ])
  ]);
}

function fcRenderAvance(e) {
  if (e.type !== "Avance") return null;
  const a = e.avance;
  const check = a.check === "…" ? fcEl("span", { class: "rj-hint" }, [fcEl("i", { class: "bi bi-arrow-repeat rj-spin" }), " Contrôle…"]) : a.check === true ? fcEl("span", { class: "fc-ok", text: "Versement exécuté trouvé dans la caisse" }) : a.check === false ? fcEl("span", { class: "rj-msg-inline", text: "Aucun versement exécuté sous ce numéro" }) : null;
  return fcSection("Avance", [
    fcEl("div", { class: "fc-form" }, [
      fcField("Avance en", fcSelect(a.mode, [["pourcent", "Pourcentage du TTC"], ["valeur", "Montant"]], (v) => { a.mode = v; fcMarkDirty(); renderFactures(); })),
      fcField(a.mode === "pourcent" ? "Pourcentage (%)" : "Montant (FCFA)", fcText(a, "valeur", { inputmode: "decimal" })),
      fcField("Avance déjà versée par le client", fcSelect(a.versee ? "oui" : "non", [["non", "Non"], ["oui", "Oui"]], (v) => { a.versee = v === "oui"; fcMarkDirty(); renderFactures(); })),
      a.versee ? fcField("Justificatif", fcSelect(a.justificatif, [["caisse", "Caisse Groupe Magnong (pièce de caisse)"], ["autre", "Autre (versement hors caisse)"]], (v) => { a.justificatif = v; fcMarkDirty(); renderFactures(); })) : null,
      a.versee && a.justificatif === "caisse"
        ? fcField("N° de la pièce de caisse", fcEl("div", { class: "fc-inline" }, [
            fcEl("input", { type: "text", class: "rj-input rj-input--text", value: a.piece_caisse, maxlength: 50, oninput: (ev) => { a.piece_caisse = ev.target.value; a.check = null; fcMarkDirty(); fcRefreshComputed(); } }),
            fcEl("button", { type: "button", class: "btn-refresh", onclick: fcCheckPiece }, "Vérifier"),
            check
          ]), { wide: true, hint: "Contrôlé dans jtrucks_caisse : versement exécuté (obligatoire à l'émission)" })
        : null
    ])
  ]);
}

function fcRenderPerso(e) {
  const p = e.perso;
  const group = (title, list, obj) => fcEl("fieldset", { class: "fc-perso" }, [fcEl("legend", { text: title }), ...list.map(([k, label]) => fcCheck(label, !!obj[k], (v) => { obj[k] = v; fcMarkDirty(); }))]);
  const cols = fcEl("fieldset", { class: "fc-perso" }, [
    fcEl("legend", { text: "Colonnes du tableau" }),
    ...FC_COLONNES.map(([k, label]) => fcCheck(label, p.colonnes.includes(k), (v) => {
      p.colonnes = FC_COLONNES.map((c) => c[0]).filter((x) => (x === k ? v : p.colonnes.includes(x)));
      fcMarkDirty();
    }, { disabled: p.affichage === "une_ligne" && !FC_COLONNES_UNE_LIGNE.includes(k) }))
  ]);
  return fcEl("details", { class: "fc-details" }, [
    fcEl("summary", { text: "Personnalisation du PDF (mentions, totaux, colonnes)" }),
    fcEl("div", { class: "fc-form" }, [
      fcField("Affichage des lignes", fcSelect(p.affichage, [["lignes", "Une ligne par élément facturé"], ["une_ligne", "Affichage sur une ligne (description globale)"]], (v) => { p.affichage = v; fcMarkDirty(); renderFactures(); })),
      p.affichage === "une_ligne" ? fcField("Description globale", fcText(p, "description_globale", { maxlength: 1000, placeholder: "ex. Transport de 12 conteneurs du 01/12 au 15/12" }), { wide: true }) : null
    ]),
    fcEl("div", { class: "fc-perso-grid" }, [group("En-tête", FC_ENTETE, p.entete), group("Totaux", FC_TOTAUX, p.totaux), cols])
  ]);
}

function fcRenderTotaux(e) {
  const f = fcEditorAsFacture(e);
  const t = f.totaux;
  const rows = [
    ["Montant brut HT", t.brut_ht],
    ["Remise", t.remise],
    ["Net HT", t.net_ht],
    ["TVA 19,25 %", t.tva],
    ["Total TTC", t.ttc, true]
  ];
  if (t.avance !== null) rows.push([e.type === "Solde" ? "Avance déjà facturée" : "Avance", t.avance]);
  if (t.solde !== null) rows.push(["Solde", t.solde]);
  rows.push(["Net à payer", t.net_a_payer, true]);
  return fcEl("div", { class: "fc-totaux", id: "fc-totaux" }, [
    fcEl("table", {}, fcEl("tbody", {}, rows.map(([l, v, strong]) => fcEl("tr", { class: strong ? "fc-totaux__strong" : null }, [fcEl("th", { text: l }), fcEl("td", { text: `${fcFmt(v)} FCFA` })])))),
    fcEl("p", { class: "fc-lettres", text: `Arrêtée à la somme de : ${fcEnLettres(t.net_a_payer)} francs CFA.` })
  ]);
}

function fcRenderMessages(e) {
  const box = document.getElementById("fc-messages");
  if (!box) return;
  box.replaceChildren();
  const errors = fcErrors(e);
  const warnings = fcWarnings(e);
  if (errors.length) box.append(fcEl("div", { class: "rj-msg rj-msg--error" }, [fcEl("strong", { text: "À compléter :" }), fcEl("ul", {}, errors.map((m) => fcEl("li", { text: m })))]));
  if (warnings.length) box.append(fcEl("div", { class: "rj-msg rj-msg--warning" }, [fcEl("strong", { text: "À vérifier :" }), fcEl("ul", {}, warnings.map((m) => fcEl("li", { text: m })))]));
  const busy = e.saving || e.emitting;
  const save = document.getElementById("btn-fc-save");
  if (save) save.disabled = busy || errors.length > 0 || (!e.dirty && !!e.id);
  const emit = document.getElementById("btn-fc-emettre");
  if (emit) emit.disabled = busy || errors.length > 0;
}

/** Ne redessine que les montants et les messages (garde le focus des champs). */
function fcRefreshComputed() {
  const e = FacturesState.editor;
  if (!e) return;
  document.querySelectorAll("[data-fc-ligne]").forEach((cell) => {
    const l = e.lignes[Number(cell.dataset.fcLigne)];
    cell.textContent = l && l.selected ? fcFmt(fcMontants(l).ttc) : "";
  });
  const tot = document.getElementById("fc-totaux");
  if (tot) tot.replaceWith(fcRenderTotaux(e));
  fcRenderMessages(e);
}

function fcRenderConfirm(e) {
  if (!e.confirming) return null;
  const f = fcEditorAsFacture(e);
  const what = FC_TYPE[e.type].lignes === "table" ? ` Les ${f.contenu.lignes.length} ligne(s) seront marquées facturées dans jtrucks_facture.` : "";
  return fcEl("div", { class: "rj-confirm", role: "alertdialog", "aria-labelledby": "fc-confirm-title" }, [
    fcEl("div", { id: "fc-confirm-title", class: "rj-confirm__title", text: `Émettre la ${FC_TYPE[e.type].titre.toLowerCase()} de ${e.client.nom} (${fcFmt(f.totaux.net_a_payer)} FCFA à payer) ?` }),
    fcEl("p", { text: `Un numéro définitif lui sera attribué (compteur du client dans FormSolution).${what} Une facture émise ne se modifie plus et ne se supprime plus depuis le Monitor : une erreur se corrige par un avoir. Le PDF final sera téléchargé.` }),
    fcEl("div", { class: "rj-confirm__actions" }, [
      fcEl("button", { type: "button", class: "btn-refresh rj-btn-danger", id: "btn-fc-confirmer", disabled: e.emitting, onclick: fcConfirmEmission }, [fcEl("i", { class: e.emitting ? "bi bi-arrow-repeat rj-spin" : "bi bi-send-check", "aria-hidden": "true" }), e.emitting ? " Émission en cours…" : " Confirmer l'émission"]),
      fcEl("button", { type: "button", class: "btn-refresh", disabled: e.emitting, onclick: () => { e.confirming = false; renderFactures(); } }, "Annuler")
    ])
  ]);
}

function fcRenderEditor(e) {
  const title = e.id ? `${FC_TYPE[e.type].titre} — brouillon n° ${e.id}` : `Nouvelle ${FC_TYPE[e.type].titre.toLowerCase()}`;
  return fcEl("div", { class: "fc-editor", id: "fc-editor" }, [
    fcEl("div", { class: "fc-editor__head" }, [
      fcEl("div", {}, [fcEl("div", { class: "panel__title", text: title }), fcEl("div", { class: "panel__subtitle", text: e.dirty ? "Modifications non enregistrées" : e.id ? "Brouillon enregistré" : "Pas encore enregistré" })]),
      fcEl("button", { type: "button", class: "btn-refresh", onclick: fcCloseEditor }, [fcEl("i", { class: "bi bi-x-lg", "aria-hidden": "true" }), " Fermer"])
    ]),
    fcRenderTypeClient(e),
    fcRenderLignes(e),
    fcRenderAvance(e),
    fcRenderInfos(e),
    fcRenderPerso(e),
    fcRenderTotaux(e),
    fcEl("div", { id: "fc-messages" }),
    fcRenderConfirm(e),
    fcEl("div", { class: "fc-editor__actions" }, [
      fcEl("button", { type: "button", class: "btn-refresh", id: "btn-fc-save", onclick: fcSave }, [fcEl("i", { class: e.saving ? "bi bi-arrow-repeat rj-spin" : "bi bi-save", "aria-hidden": "true" }), e.saving ? " Enregistrement…" : " Enregistrer le brouillon"]),
      fcEl("button", { type: "button", class: "btn-refresh", onclick: () => generateFacturePdf(fcEditorAsFacture(e), { final: false }) }, [fcEl("i", { class: "bi bi-file-earmark-pdf", "aria-hidden": "true" }), " Aperçu PDF"]),
      fcEl("button", { type: "button", class: "btn-refresh rj-btn-danger", id: "btn-fc-emettre", onclick: fcStartEmission }, [fcEl("i", { class: "bi bi-send-check", "aria-hidden": "true" }), " Émettre la facture"]),
      e.id ? fcEl("button", { type: "button", class: "btn-refresh", onclick: () => fcDelete(e.id) }, [fcEl("i", { class: "bi bi-trash", "aria-hidden": "true" }), " Supprimer le brouillon"]) : null
    ])
  ]);
}

let fcRendering = false;
let fcRenderAgain = false;

/**
 * Redessine le panneau. Retirer le champ qui a le focus déclenche son
 * « change » (et donc un redessin) pendant le redessin : celui-ci est alors
 * refait juste après, au lieu d'être imbriqué.
 */
function renderFactures() {
  if (fcRendering) {
    fcRenderAgain = true;
    return;
  }
  fcRendering = true;
  try {
    do {
      fcRenderAgain = false;
      fcRenderNow();
    } while (fcRenderAgain);
  } finally {
    fcRendering = false;
  }
}

function fcRenderNow() {
  const box = document.getElementById("fc-body");
  if (!box) return;
  // Menus « Colonnes » de l'affichage précédent (rattachés à <body>).
  document.querySelectorAll("body > .fc-colpick__panel").forEach((p) => p.remove());
  const s = FacturesState;
  const info = document.getElementById("fc-info");
  if (info) {
    const parts = [];
    if (s.loaded) {
      const b = s.factures.filter((f) => f.statut === "BROUILLON").length;
      parts.push(`${s.factures.length - b} émise(s), ${b} brouillon(s)`);
    }
    if (s.source) parts.push(`Tables : ${s.source}`);
    if (s.loaded && !fcCanEdit()) parts.push("lecture seule (droit STUDIO_DATASOURCE_EDIT requis pour établir une facture)");
    info.textContent = parts.join(" · ") || "Brouillons et factures émises depuis le Monitor";
  }
  const nouveau = document.getElementById("btn-fc-nouvelle");
  if (nouveau) nouveau.hidden = !s.loaded || !fcCanEdit();

  if (s.loading && !s.loaded) {
    box.replaceChildren(fcEl("div", { class: "block-state" }, [fcEl("i", { class: "bi bi-arrow-repeat rj-spin", "aria-hidden": "true" }), " Lecture des factures…"]));
    return;
  }
  if (s.error && !s.loaded) {
    box.replaceChildren(fcEl("div", { class: "block-state" }, [fcEl("p", { text: s.error }), fcEl("button", { type: "button", class: "btn-refresh", onclick: () => loadFactures(true) }, [fcEl("i", { class: "bi bi-arrow-clockwise", "aria-hidden": "true" }), " Réessayer"])]));
    return;
  }
  // Garde la position de défilement du tableau des lignes pendant les redessins.
  const scroller = box.querySelector(".fc-lines");
  const scrollTop = scroller ? scroller.scrollTop : 0;
  // replaceChildren écrirait « null » : les blocs absents sont retirés.
  box.replaceChildren(...[
    s.error ? fcEl("div", { class: "rj-msg rj-msg--error", text: s.error }) : null,
    s.editor ? fcRenderEditor(s.editor) : fcRenderResume(false),
    fcEl("div", { class: "rj-section__head fc-list-head" }, fcEl("span", { class: "rj-section__title", text: "Factures du Monitor" })),
    fcEl("div", { id: "fc-list" }, fcRenderList())
  ].filter(Boolean));
  const sc = box.querySelector(".fc-lines");
  if (sc) sc.scrollTop = scrollTop;
  box.querySelectorAll(".fc-colpick[open]").forEach(fcPlacePicker);
  if (s.editor) fcRenderMessages(s.editor);
}

/* ───────── PDF (papier à en-tête, charte du rapport journalier) ───────── */

const FC_PDF = {
  navy: [40, 56, 144],
  navyDark: [28, 40, 110],
  yellow: [248, 192, 0],
  yellowTint: [255, 247, 220],
  totalTint: [234, 237, 248],
  zebra: [247, 248, 252],
  rule: [222, 226, 238],
  ink: [33, 37, 41],
  muted: [120, 126, 140],
  red: [190, 30, 45]
};

/**
 * Facture A4 sur le papier à en-tête : titre et numéro, cadres « Facture » et
 * « Client » (mentions choisies), objet, tableau des lignes (colonnes
 * choisies, ou une seule ligne globale), totaux, montant en lettres, avance /
 * solde / avoir, règlement, signature. Brouillon : bandeau « APERÇU ».
 */
async function generateFacturePdf(f, { final = false } = {}) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  const C = FC_PDF;
  const c = f.contenu;
  const p = { ...fcDefaultPerso(f.type), ...c.perso };
  const E = p.entete;
  const T = p.totaux;
  const t = f.totaux;
  const tx = (v) => cleanPdfCellText(v);

  const lignes = c.lignes;
  const montants = lignes.map((l) => fcMontants(l));
  let cols = FC_COLONNES.filter((col) => p.colonnes.includes(col[0]));
  if (p.affichage === "une_ligne") cols = cols.filter((col) => FC_COLONNES_UNE_LIGNE.includes(col[0]));
  if (!cols.some((col) => col[0] === "description")) cols.unshift(FC_COLONNES.find((col) => col[0] === "description"));
  const orientation = cols.length > 9 ? "landscape" : "portrait";
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const margins = await applyPdfPageTemplate(doc, orientation);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const usable = pageWidth - margins.left - margins.right;
  const left = margins.left;
  const right = pageWidth - margins.right;
  let y = margins.top - 8;
  const ensureSpace = (h) => {
    if (y + h > pageHeight - margins.bottom) {
      doc.addPage();
      y = margins.top;
    }
  };

  // Titre et numéro
  const emission = c.emission;
  const dateFacture = emission ? emission.date : fcToday();
  const echeance = f.dateEcheance || fcAddDays(dateFacture, c.infos.delai_paiement || 0);
  let numero = f.reference || "";
  if (numero && !E.reference_avec_precision) numero = numero.replace(/\/-[A-Z]+$/, "");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...C.navy);
  doc.text(tx(FC_TYPE[f.type].titre.toUpperCase()), pageWidth / 2, y, { align: "center" });
  doc.setFillColor(...C.yellow);
  doc.rect(pageWidth / 2 - 22, y + 8, 44, 2.2, "F");
  y += 24;
  doc.setFontSize(10.5);
  doc.setTextColor(...C.ink);
  doc.text(tx(numero ? `N° ${numero}` : `Brouillon n° ${f.id || "—"} (numéro attribué à l'émission)`), pageWidth / 2, y, { align: "center" });
  y += 6;
  if (!final || f.statut !== "EMISE") {
    const label = "APERÇU — FACTURE NON ÉMISE";
    doc.setFontSize(7);
    const w = doc.getTextWidth(label) + 16;
    doc.setDrawColor(...C.red);
    doc.setLineWidth(0.7);
    doc.roundedRect(pageWidth / 2 - w / 2, y + 2, w, 12, 6, 6, "S");
    doc.setTextColor(...C.red);
    doc.text(label, pageWidth / 2, y + 10.3, { align: "center" });
    y += 16;
  }
  y += 8;

  // Cadres « Facture » et « Client »
  const info = [];
  const add = (key, label, value) => {
    if (E[key] && value !== "" && value !== null && value !== undefined) info.push([label, String(value)]);
  };
  add("type", "Type", FC_TYPE[f.type].label);
  add("date_facturation", "Date de facturation", rapportFrDate(dateFacture));
  if (f.type !== "Proforma") add("date_echeance", "Date d'échéance", rapportFrDate(echeance));
  add("code", "Code client", c.client.code);
  add("numero_commande", "N° de commande", c.infos.numero_commande);
  add("date_commande", "Date de commande", rapportFrDate(c.infos.date_commande));
  add("date_depart", "Date de départ", rapportFrDate(c.infos.date_depart));
  add("date_livraison", "Date de livraison", rapportFrDate(c.infos.date_livraison));
  add("bc_client", "BC client", c.infos.bc_client);
  add("dossier_client", "Dossier client", c.infos.dossier_client);
  add("client_final", "Client final", c.infos.client_final);
  add("monnaie", "Monnaie", c.infos.monnaie || "FCFA");
  if (f.type === "Solde" && c.solde) info.push(["Facture d'avance", c.solde.avance_reference]);
  if (f.type === "Avoir" && c.avoir) info.push(["Facture initiale", c.avoir.facture_initiale]);
  const cli = [];
  const addC = (key, label, value) => {
    if (E[key] && value) cli.push([label, String(value)]);
  };
  addC("nom_client", "", c.client.nom);
  addC("niu", "NIU", c.client.niu);
  addC("rccm", "RCCM", c.client.rc);
  addC("adresse", "Adresse", [c.client.adresse, c.client.bp ? `BP ${c.client.bp}` : "", c.client.ville].filter(Boolean).join(", "));
  addC("telephone", "Tél.", c.client.telephone);
  addC("email", "E-mail", c.client.email);

  const gap = 18;
  const boxW = (usable - gap) / 2;
  const boxTitle = (label, x) => {
    doc.setFillColor(...C.yellow);
    doc.rect(x, y, 3, 10, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(...C.navy);
    doc.text(tx(label.toUpperCase()), x + 8, y + 8, { charSpace: 0.5 });
  };
  const boxBody = (rows, x, top) => {
    let yy = top + 12;
    doc.setFontSize(8.4);
    rows.forEach(([label, value], idx) => {
      if (!label) {
        doc.setFont("helvetica", "bold");
        doc.setTextColor(...C.ink);
        const lines = doc.splitTextToSize(tx(value), boxW - 16);
        doc.text(lines, x + 8, yy);
        yy += lines.length * 10.5 + 2;
        return;
      }
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...C.muted);
      doc.text(tx(label), x + 8, yy);
      doc.setTextColor(...C.ink);
      const lines = doc.splitTextToSize(tx(value), boxW * 0.58);
      doc.text(lines, x + boxW - 8, yy, { align: "right" });
      yy += Math.max(1, lines.length) * 10.5;
      if (idx < rows.length - 1) {
        doc.setDrawColor(...C.rule);
        doc.setLineWidth(0.4);
        doc.line(x + 8, yy - 7, x + boxW - 8, yy - 7);
      }
    });
    return yy - top;
  };
  if (info.length || cli.length) {
    ensureSpace(110);
    boxTitle("Facture", left);
    boxTitle("Client", left + boxW + gap);
    y += 15;
    // Hauteur : mesurée sur un premier passage hors page.
    const measure = (rows) => rows.reduce((h, [label, value]) => h + (label ? Math.max(1, doc.splitTextToSize(tx(value), boxW * 0.58).length) * 10.5 : doc.splitTextToSize(tx(value), boxW - 16).length * 10.5 + 2), 12);
    const h = Math.max(measure(info), measure(cli)) + 4;
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.8);
    doc.roundedRect(left, y, boxW, h, 4, 4, "S");
    doc.roundedRect(left + boxW + gap, y, boxW, h, 4, 4, "S");
    boxBody(info, left, y);
    boxBody(cli, left + boxW + gap, y);
    y += h + 10;
  }

  if (c.infos.intitule) {
    ensureSpace(30);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...C.navy);
    doc.text("Objet :", left, y + 8);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...C.ink);
    const lines = doc.splitTextToSize(tx(c.infos.intitule), usable - 44);
    doc.text(lines, left + 40, y + 8);
    y += lines.length * 11 + 8;
  }

  // Tableau des lignes
  let body;
  if (p.affichage === "une_ligne") {
    const total = montants.reduce((a, m) => ({ ht: a.ht + m.ht, remise: a.remise + m.remise, net: a.net + m.net, tva: a.tva + m.tva, ttc: a.ttc + m.ttc }), { ht: 0, remise: 0, net: 0, tva: 0, ttc: 0 });
    const qte = lignes.reduce((a, l) => a + (Number(l.quantite) || 0), 0);
    const one = { description: p.description_globale || c.infos.intitule || lignes.map((l) => l.description).join(", "), quantite: qte, infos: {}, tva: lignes.some((l) => l.tva) };
    body = [cols.map((col) => {
      if (col[0] === "numero_ordre") return "1";
      if (col[0] === "quantite") return fcFmt(qte, 2);
      if (col[0] === "description") return one.description;
      return col[3](one, 0, total);
    })];
  } else {
    body = lignes.map((l, i) => cols.map((col) => col[3](l, i, montants[i]) ?? ""));
  }
  const numericIdx = cols.map((col, i) => (col[4] ? i : -1)).filter((i) => i >= 0);
  const descIdx = cols.findIndex((col) => col[0] === "description");
  doc.autoTable({
    startY: y + 4,
    theme: "plain",
    head: [cols.map((col) => tx(col[1]))],
    body: body.map((r) => r.map((v) => tx(v))),
    tableWidth: usable,
    margin: { left: margins.left, right: margins.right, top: margins.top, bottom: margins.bottom },
    styles: { font: "helvetica", fontSize: cols.length > 9 ? 7.2 : 8, textColor: C.ink, cellPadding: { top: 3.4, bottom: 3.4, left: 4, right: 4 }, lineColor: C.rule, lineWidth: { bottom: 0.5 }, valign: "middle", overflow: "linebreak" },
    headStyles: { fillColor: C.navy, textColor: 255, fontStyle: "bold", fontSize: cols.length > 9 ? 6.8 : 7.4, lineWidth: 0 },
    alternateRowStyles: { fillColor: C.zebra },
    columnStyles: descIdx >= 0 ? { [descIdx]: { cellWidth: "auto", minCellWidth: 110 } } : {},
    didParseCell: (d) => {
      if (numericIdx.includes(d.column.index)) d.cell.styles.halign = "right";
    }
  });
  y = doc.lastAutoTable.finalY + 10;

  // Totaux (encadré à droite) et montant en lettres
  const totRows = [];
  const addT = (key, label, value, strong = false) => {
    if (T[key] && value !== null && value !== undefined) totRows.push([label, value, strong]);
  };
  addT("brut_ht", "Montant brut HT", t.brut_ht);
  if (t.remise) addT("remise", "Remise", -t.remise);
  addT("net_ht", "Net HT", t.net_ht);
  addT("tva", "TVA 19,25 %", t.tva);
  addT("ttc", "Total TTC", t.ttc, true);
  if (t.avance !== null) addT("avance", f.type === "Solde" ? `Avance (${c.solde ? c.solde.avance_reference : ""})` : c.avance && c.avance.mode === "pourcent" ? `Avance (${fcFmt(c.avance.valeur, 2)} %)` : "Avance", f.type === "Solde" ? -t.avance : t.avance);
  if (t.solde !== null) addT("solde", f.type === "Avance" ? "Solde restant" : "Solde", t.solde);
  if (t.poids) addT("poids", "Poids total", null);
  const totW = Math.min(250, usable * 0.5);
  ensureSpace(totRows.length * 15 + 60);
  let ty = y;
  totRows.forEach(([label, value, strong]) => {
    if (strong) {
      doc.setFillColor(...C.totalTint);
      doc.rect(right - totW, ty - 9.5, totW, 14, "F");
    }
    doc.setFont("helvetica", strong ? "bold" : "normal");
    doc.setFontSize(8.6);
    doc.setTextColor(...C.ink);
    doc.text(tx(label), right - totW + 6, ty);
    doc.text(tx(`${fcFmt(value)} FCFA`), right - 6, ty, { align: "right" });
    ty += 14;
  });
  if (T.poids && t.poids) {
    doc.setFont("helvetica", "normal");
    doc.text(tx("Poids total"), right - totW + 6, ty);
    doc.text(tx(fcFmt(t.poids, 2)), right - 6, ty, { align: "right" });
    ty += 14;
  }
  if (T.net_a_payer) {
    doc.setFillColor(...C.navy);
    doc.rect(right - totW, ty - 10, totW, 16, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.4);
    doc.setTextColor(255, 255, 255);
    doc.text(f.type === "Avoir" ? "Montant de l'avoir" : "Net à payer", right - totW + 6, ty + 1);
    doc.text(tx(`${fcFmt(t.net_a_payer)} FCFA`), right - 6, ty + 1, { align: "right" });
    ty += 18;
  }
  // À gauche des totaux : montant en lettres, avance, avoir, règlement.
  let ly = y;
  const leftW = usable - totW - 16;
  const para = (label, value) => {
    if (!value) return;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(...C.navy);
    doc.text(tx(label), left, ly);
    ly += 10;
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...C.ink);
    const lines = doc.splitTextToSize(tx(value), leftW);
    doc.text(lines, left, ly);
    ly += lines.length * 10 + 5;
  };
  para(f.type === "Avoir" ? "Arrêté le présent avoir à la somme de :" : "Arrêtée la présente facture à la somme de :", `${fcEnLettres(t.net_a_payer)} francs CFA${t.tva ? " TTC" : ""}.`);
  if (f.type === "Avance" && c.avance) {
    const v = c.avance.versee ? (c.avance.justificatif === "caisse" ? `Avance versée en caisse (pièce n° ${c.avance.piece_caisse}).` : "Avance versée hors caisse.") : "Avance à régler à réception de la facture.";
    para("Avance", v);
  }
  if (f.type === "Avoir" && c.avoir) para("Motif de l'avoir", c.avoir.motif);
  const reglement = [c.infos.mode_paiement ? `Mode de paiement : ${c.infos.mode_paiement}` : "", c.infos.banque ? `Banque : ${c.infos.banque}` : "", c.infos.rib ? `RIB : ${c.infos.rib}` : ""].filter(Boolean).join("\n");
  if (f.type !== "Avoir") para("Règlement", reglement);
  y = Math.max(ly, ty) + 10;

  // Signature
  ensureSpace(80);
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8.8);
  doc.setTextColor(...C.ink);
  doc.text(tx(`Fait à Douala, le ${rapportFrDate(dateFacture)}`), right, y, { align: "right" });
  y += 10;
  const sw = Math.min(220, usable * 0.45);
  doc.setFillColor(...C.yellow);
  doc.rect(right - sw, y, 3, 10, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.4);
  doc.setTextColor(...C.navy);
  doc.text("LA DIRECTION", right - sw + 8, y + 8, { charSpace: 0.5 });
  doc.setDrawColor(...C.rule);
  doc.setLineWidth(0.8);
  doc.roundedRect(right - sw, y + 15, sw, 46, 4, 4, "S");

  const safe = (numero || `brouillon-${f.id || "nouveau"}`).replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  doc.save(`facture_${safe}${final && f.statut === "EMISE" ? "" : "_apercu"}.pdf`);
}

/* ───────── Initialisation ───────── */

function initFactures() {
  if (!document.getElementById("panel-factures")) return;
  document.getElementById("btn-fc-refresh")?.addEventListener("click", () => loadFactures(true));
  document.addEventListener("click", (ev) => {
    if (!ev.target.closest || !ev.target.closest(".fc-colpick, .fc-colpick__panel")) fcClosePickers();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") fcClosePickers();
  });
  window.addEventListener("scroll", (ev) => {
    if (!(ev.target instanceof Element && ev.target.closest(".fc-colpick__panel, .fc-lines, #fc-list-box, .fc-resume__box"))) fcClosePickers();
  }, true);
  document.getElementById("btn-fc-nouvelle")?.addEventListener("click", () => {
    if (FacturesState.editor && FacturesState.editor.dirty && !window.confirm("Abandonner la facture en cours ?")) return;
    fcOpenEditor(fcNewEditor("Globale"));
  });
  renderFactures();
}
