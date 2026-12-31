/**
 * JTrucks Monitor — Client FormSolution
 *
 * SEUL module qui connaît les noms de vues et les paramètres de requête.
 *
 * CORRECTIF session — ce module ne pose plus JAMAIS de header
 * Authorization sur les requêtes de données : le login Basic Auth est
 * fait une seule fois par assets/js/api/session.js (doLogin), et toutes
 * les requêtes de vues réutilisent ici le cookie de session posé à ce
 * moment-là via fetchWithCookies()/credentials:"include". C'est ce qui
 * évite de recréer une session FormSolution à chaque appel.
 *
 * L'URL de base (FORMSOLUTION_API_BASE) est définie une seule fois dans
 * session.js — toujours un chemin relatif ("/api"), jamais codé en dur
 * sur localhost, qu'on soit en dev ou en prod (le proxy server/proxy.js
 * sert le front et l'API sur la même origine dans les deux cas).
 */

// Vues FormSolution "par module" (commande, voyage…). Leurs champs métier
// sont imbriqués sous row.<module> : ils sont remis à plat au chargement
// par normalizeRow() (voir VIEW_FIELD_MAPS plus bas), le reste du code lit
// donc toujours les anciens noms de champs des vues jtrucks_*.
const VIEWS = {
  commandes: "commande",
  // Facturation : plus de vue FormSolution, la facturation se fait dans le
  // Monitor (Store.data.factures / factures_global : factures-metrics.js).
  guerite: "guerite",
  // CORRECTIF v10 : ne plus utiliser jtrucks_voyages_jour / jtrucks_voyages_semaine
  // (chevauchement jour ⊂ semaine → double comptage). Une seule vue paramétrable.
  voyages_periode: "voyage",
  administration: "administration",
  caisse: "caisse",
  carburation: "carburation",
  // Exception Exploitation (camions/chauffeurs/assistants disponibles) :
  // jamais filtrée par la période — même vue que voyages_periode, mais
  // chargée sans filtre de date pour refléter l'état actuel du système.
  voyages_temps_reel: "voyage",
  // Modification 2 : l'ancienne vue voyages_30j (fenêtre fixe indépendante
  // du filtre global) a été retirée — les tops chauffeurs/véhicules
  // utilisent désormais voyages_periode déjà filtré par la période active.

  // KPI "Quantité restante dans les cuves" : un STOCK (état courant), pas
  // une donnée d'activité — jamais filtré par la période. Requête nommée
  // FormSolution (rest/execute), lue par fetchListeCuves().
  cuves: "liste_des_cuves"
};

const MODULE_LABELS = {
  commandes: "Commande",
  factures: "Facturation",
  guerite: "Guérite",
  voyages_periode: "Voyage",
  administration: "Administration",
  caisse: "Caisse",
  carburation: "Carburation",
  voyages_temps_reel: "Voyage",
  cuves: "Carburation",
  carburation_execution: "Carburation",
  commandes_extended: "Commande"
};

/**
 * Remise à plat des nouvelles vues : { ancien champ: chemin dans la
 * nouvelle ligne, liste de chemins (le premier renseigné l'emporte) ou
 * fonction(ligne) → valeur }. L'ordre des clés reproduit celui des anciennes vues
 * jtrucks_* car les tableaux dynamiques ordonnent leurs colonnes par ordre
 * d'apparition des clés (collectDynamicColumns, tables.js). `fileName` est
 * l'ancien `reference`. Les vues absentes d'ici (administration, factures)
 * sont gardées telles quelles.
 */
const VIEW_FIELD_MAPS = {
  commande: {
    reference: "fileName",
    numero_commande: "commande.numero",
    date_commande: "commande.date",
    description_commande: "commande.description",
    client_code: "commande.Client.code",
    client_nom: "commande.Client.nom",
    client_compte: "commande.Client.compte",
    marchandise: "commande.Marchandise.nom",
    poids: "commande.Marchandise.poids",
    valeur: "commande.Marchandise.valeur",
    conditionnement: "commande.Marchandise.conditionnement",
    type_voyage: "commande.type_voyage",
    nombre_voyage: "commande.nombre_voyage",
    lieu_chargement: "commande.lieu_chargement",
    date_livraison: "commande.date_livraison",
    lieu_livraison: "commande.lieu_livraison",
    unite_facturation: "commande.unite_facturation",
    quantite: "commande.quantite",
    montant_unitaire: "commande.prix_unitaire",
    montant: "commande.montant",
    commercial: "commande.Commercial.nom",
    commercial_observations: "commande.Commercial.observations_generales",
    statut: "commande.statut",
    workflowStatus: "workflowStatus",
    lastUpdate: "lastUpdate",
    application: "application",
    gestionnaire: "commande.Gestionnaire.nom"
  },
  voyage: {
    reference: "fileName",
    statut: "voyage.statut",
    // numero_commande : absent de la vue voyage, introuvable ailleurs.
    numero_voyage: "fileName",
    type_voyage: "voyage.type",
    espace: "voyage.espace",
    phase: "voyage.phase",
    // Client : plus de champ dédié, cf. getVoyageClient().
    code_client: (row) => getVoyageClient(row).code,
    nom_client: (row) => getVoyageClient(row).nom,
    marchandise: "voyage.Marchandise.nom",
    poids: "voyage.Marchandise.poids",
    valeur: "voyage.Marchandise.valeur",
    date_chargement: "voyage.date_chargement",
    lieu_chargement: "voyage.lieu_chargement",
    lieu_depart: "voyage.lieu_depart",
    lieu_livraison: "voyage.lieu_livraison",
    lieu_retour: "voyage.lieu_retour",
    date_depart: "voyage.date_depart",
    date_depart_effectif: "voyage.date_depart_effectif",
    date_livraison: "voyage.date_livraison",
    date_retour: "voyage.date_retour",
    nombre_tours: "voyage.nombre_tours",
    vehicule_identifiant: "voyage.Vehicule.identifiant",
    vehicule_immatriculation: "voyage.Vehicule.immatriculation",
    unite_facturation: "voyage.unite_facturation",
    quantite: "voyage.quantite",
    prix_unitaire: "voyage.prix_unitaire",
    montant_voyage: "voyage.montant",
    chauffeur_matricule: "voyage.Chauffeur.matricule",
    chauffeur_nom: "voyage.Chauffeur.nom",
    chauffeur_frais_mission: "voyage.Chauffeur.montant_frais_mission",
    observations_logisticien: "voyage.Gestionnaire.observations",
    logisticien: "voyage.Gestionnaire.nom",
    briefings: "voyage.briefings",
    qhsse_nom: "voyage.Briefer.nom",
    decision_respologique: "voyage.Validateur1.decision",
    respologique_nom: "voyage.Validateur1.nom",
    observations_respologique: "voyage.Validateur1.observations",
    decision_validateur: "voyage.Validateur2.decision",
    validateur_nom: "voyage.Validateur2.nom",
    observations_validateur: "voyage.Validateur2.observations",
    workflowStatus: "workflowStatus",
    lastUpdate: "lastUpdate",
    application: "application",
    // voyage.Evenements (tableau) — et non voyage.evenements, qui est une chaîne.
    evenements: "voyage.Evenements",
    reference_colis: "voyage.Marchandise.references_colis",
    heure_depart_effectif: "voyage.heure_depart_effectif",
    precision_chargement: "voyage.lieu_chargement_precision",
    precision_depart: "voyage.lieu_depart_precision",
    precision_livraison: "voyage.lieu_livraison_precision",
    precision_retour: "voyage.lieu_retour_precision",
    remorque_identifiant: "voyage.Vehicule.identifiant_remorque",
    remorque_immatriculation: "voyage.Vehicule.immatriculation_remorque",
    assistant_matricule: "voyage.AssistantChauffeur.matricule",
    assistant_nom: "voyage.AssistantChauffeur.nom",
    date_retour_effectif: "voyage.date_retour_effectif"
  },
  caisse: {
    reference: "fileName",
    type: "caisse.Operation.type",
    source: "caisse.Operation.source",
    reference_source: "caisse.Operation.reference_source",
    demandeur_nom: "caisse.Operation.Demandeur.nom",
    emetteur_nom: "caisse.Operation.Emetteur.nom",
    infos_motifs: "caisse.Operation.Motifs",
    montant: "caisse.Operation.montant",
    moyen_paiement: "caisse.Operation.moyen_paiement",
    statut: "caisse.statut",
    workflowStatus: "workflowStatus",
    lastUpdate: "lastUpdate",
    application: "application",
    beneficiaire_nom: "caisse.Operation.Beneficiaire.nom"
  },
  // Deux versions du formulaire coexistent : l'ancienne (Contexte /
  // Vehicule / Chauffeur / Decision, jusqu'au 24/09/2026) et la nouvelle
  // (tout sous Autorisation, depuis le 08/09/2026). Premier chemin renseigné.
  guerite: {
    reference: "fileName",
    motif: ["guerite.Contexte.motif", "guerite.Autorisation.motif"],
    date_sortie: "guerite.Sortie.date",
    heure_sortie: "guerite.Sortie.heure",
    immatriculation_tracteur: [
      "guerite.Vehicule.immatriculation_vehicule",
      "guerite.Autorisation.immatriculation_tracteur"
    ],
    immatriculation_remorque: [
      "guerite.Vehicule.immatriculation_remorque",
      "guerite.Autorisation.immatriculation_remorque"
    ],
    numero_portiere: ["guerite.Vehicule.numero_portiere", "guerite.Autorisation.numero_portiere"],
    chauffeur_matricule: ["guerite.Chauffeur.matricule", "guerite.Autorisation.matricule_chauffeur"],
    chauffeur_nom: ["guerite.Chauffeur.nom_chauffeur", "guerite.Autorisation.nom_chauffeur"],
    client: ["guerite.Contexte.client", "guerite.Autorisation.client"],
    lieu_chargement: ["guerite.Contexte.lieu_chargement", "guerite.Autorisation.lieu_chargement"],
    lieu_livraison: ["guerite.Contexte.lieu_livraison", "guerite.Autorisation.lieu_livraison"],
    marchandise: ["guerite.Contexte.marchandise", "guerite.Autorisation.marchandise"],
    decision_sortie: ["guerite.Decision.decision_sortie", "guerite.Sortie.decision"],
    logisticien: ["guerite.Contexte.commanditaire", "guerite.Autorisation.demandeur"],
    workflowStatus: "workflowStatus",
    lastUpdate: "lastUpdate",
    application: "application",
    statut: "guerite.statut",
    Materiel: "guerite.Materiel",
    heure_entree: "guerite.Entree.heure",
    date_entree: "guerite.Entree.date"
  },
  // L'objet `carburation` est inchangé ; seuls les champs racine disparus
  // sont recréés. Les anciens cuves[] / pompes[] racine n'existent plus :
  // computeStockCuves() (metrics.js) lit alors carburation.Cuve20m3/30m3.
  carburation: {
    application: "application",
    workflowStatus: "workflowStatus",
    lastUpdate: "lastUpdate",
    name: "fileName",
    carburation: "carburation",
    Immatriculation: "carburation.Demande.vehicule"
  }
};

function getPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/**
 * Les nouvelles vues renvoient aussi des dossiers jamais remplis (objet
 * row.<vue> absent ou vide, ou demande de carburation réduite à un motif)
 * que les anciennes vues excluaient. Un dossier réel a un statut métier —
 * sauf les réceptions de carburant (carburation.Reception), sans statut.
 */
function isFilledRow(viewName, row) {
  const business = row[viewName];
  if (!business) return false;
  if (business.statut !== undefined) return true;
  return viewName === "carburation" && business.Reception !== undefined;
}

/**
 * « Tous les champs de la vue » : en plus des champs repris par
 * VIEW_FIELD_MAPS (noms historiques, lus par les calculs), CHAQUE champ
 * renvoyé par FormSolution est gardé sur la ligne et devient une colonne :
 *  - sous-objet mis à plat : commande.Client.adresse → clé "Client_adresse",
 *    libellé « Client › Adresse » (VIEW_EXTRA_LABELS, lu par humanizeFieldKey) ;
 *  - liste de valeurs simples → texte « a, b, c » ;
 *  - liste d'objets (Evenements, Materiel, Motifs, Briefings…) → gardée telle
 *    quelle : elle s'affiche dans le panneau de détail, jamais en colonne ;
 *  - un champ déjà repris par VIEW_FIELD_MAPS n'est jamais dupliqué.
 * L'objet métier de la vue est toujours parcouru, même repris en entier
 * (ex. `carburation`) : ses champs simples deviennent des colonnes, sauf ceux
 * déjà lus par une colonne calculée (VIEW_DERIVED_PATHS). Un sous-objet repris
 * en entier (ex. guerite.Materiel) reste, lui, affiché par son module.
 */
const VIEW_EXTRA_LABELS = {};

/** Champs déjà affichés par une colonne calculée : pas de colonne en double. */
const VIEW_DERIVED_PATHS = {
  // Colonnes « demande_* » et Volume du tableau Carburation (tables.js).
  carburation: [
    "carburation.Demande.motif", "carburation.Demande.date", "carburation.Demande.demandeur",
    "carburation.Demande.lieu", "carburation.Demande.chauffeur", "carburation.Demande.numero_voyage",
    "carburation.Demande.quantite"
  ]
};

/**
 * Métadonnées FormSolution d'un dossier (file:*), à la racine de chaque ligne
 * de vue : jamais mises à plat en colonnes. Celles que lisent les calculs sont
 * reprises explicitement par VIEW_FIELD_MAPS (workflowStatus, lastUpdate,
 * application). Restent affichées : fileName (n° du dossier, souvent repris
 * sous un nom métier : reference, name…) et lastUpdate (« Dernière mise à jour »).
 */
const FILE_METADATA_FIELDS = new Set([
  "uuid", "workflowstatus", "lastupdate", "application", "documents",
  "group", "lastuser", "owner", "period", "status", "step", "stepdate",
  "stepdescription", "submitdate", "indexedvalues"
]);

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isScalarList = (v) => Array.isArray(v) && v.every((x) => x === null || typeof x !== "object");

function humanizeSegment(s) {
  const t = String(s).replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(s);
}

/** Ajoute à `out` les champs de `row` qui ne sont pas encore repris. */
function addRemainingViewFields(viewName, row, map, out) {
  const consumed = new Set(VIEW_DERIVED_PATHS[viewName] || []);
  Object.values(map).forEach((p) => {
    if (typeof p === "string") consumed.add(p);
    else if (Array.isArray(p)) p.forEach((x) => consumed.add(x));
  });
  const taken = new Set(Object.keys(out).map((k) => k.toLowerCase()));
  Object.keys(map).forEach((k) => taken.add(k.toLowerCase()));

  const put = (segments, value) => {
    // Recopie du n° du dossier (ex. carburation.Demande.numero,
    // caisse.Operation.numero) : déjà affiché en « N° <module> », et ce n'est
    // pas une référence vers un autre dossier.
    if (row.fileName && value === row.fileName) return;
    let key = segments.join("_");
    if (taken.has(key.toLowerCase())) key = `${viewName}_${key}`;
    for (let i = 2; taken.has(key.toLowerCase()); i++) key = `${segments.join("_")}_${i}`;
    taken.add(key.toLowerCase());
    out[key] = isScalarList(value) ? value.filter((x) => x !== null && x !== "").join(", ") : value;
    if (!VIEW_EXTRA_LABELS[key]) VIEW_EXTRA_LABELS[key] = segments.map(humanizeSegment).join(" › ");
  };

  const walk = (obj, path, segments) => {
    Object.entries(obj).forEach(([k, v]) => {
      const p = `${path}.${k}`;
      if (v === undefined || consumed.has(p)) return;
      if (isPlainObject(v)) return walk(v, p, segments.concat(k));
      put(segments.concat(k), v);
    });
  };

  Object.entries(row).forEach(([k, v]) => {
    if (k === viewName && isPlainObject(v)) return walk(v, k, []); // champs métier, sans préfixe
    if (consumed.has(k) || FILE_METADATA_FIELDS.has(k.toLowerCase()) || v === undefined) return;
    if (isPlainObject(v)) return walk(v, k, [k]);
    put([k], v);
  });
}

/**
 * Ligne d'une nouvelle vue → ligne au format de l'ancienne vue jtrucks_*
 * (+ tous les autres champs de la vue, cf. addRemainingViewFields),
 * ou null pour un dossier vide (cf. isFilledRow).
 */
function normalizeRow(viewName, row) {
  const map = VIEW_FIELD_MAPS[viewName];
  if (!map || !row) return row;
  if (!isFilledRow(viewName, row)) return null;
  const out = { uuid: row.uuid };
  Object.entries(map).forEach(([key, path]) => {
    let v;
    if (typeof path === "function") v = path(row);
    else if (Array.isArray(path)) v = path.map((p) => getPath(row, p)).find((x) => x !== undefined);
    else v = getPath(row, path);
    if (v !== undefined) out[key] = v;
  });
  addRemainingViewFields(viewName, row, map, out);
  return out;
}

/**
 * Client d'un voyage (absent de la vue voyage) : première ligne du champ
 * voyage.resume, "Client : <nom> (<code>)". Le nom peut lui-même contenir
 * des parenthèses ("COMMERCIAL N°1(KOUGOUM CLOTAIRE) (CC1)") : le code est
 * le DERNIER groupe entre parenthèses.
 */
function parseResumeClient(resume) {
  const text = String(resume || "");
  const m = /^Client\s*:\s*(.*\S)\s+\(([^()]+)\)\s*$/m.exec(text);
  if (m) return { nom: m[1], code: m[2] };
  // Client sans code entre parenthèses (ex. « Client : NKOTTO S/C CC1 »).
  const n = /^Client\s*:\s*(.*\S)\s*$/m.exec(text);
  return n ? { nom: n[1], code: undefined } : null;
}

/**
 * Valeur indexée n° 76 d'un dossier de voyage : le nom du client, présent dès
 * la création du dossier (vérifié le 31/12/2026 : identique au client du
 * résumé sur tous les voyages qui en ont un).
 */
const VOYAGE_INDEX_CLIENT = 76;

/**
 * Client d'un voyage brut : voyage.resume (nom + code), sinon le premier
 * Evenements[].Actions[].client renseigné (nom seulement — identique au
 * resume quand les deux existent), sinon la valeur indexée du client : les
 * voyages pas encore briefés (CREE, ENREGISTRE…) n'ont pas de résumé.
 */
function getVoyageClient(row) {
  const parsed = parseResumeClient(getPath(row, "voyage.resume"));
  if (parsed) return parsed;
  for (const evt of getPath(row, "voyage.Evenements") || []) {
    for (const action of (evt && evt.Actions) || []) {
      if (action && action.client) return { nom: action.client, code: undefined };
    }
  }
  const indexed = (Array.isArray(row && row.indexedValues) ? row.indexedValues : []).find((x) => x && x.id === VOYAGE_INDEX_CLIENT);
  if (indexed && String(indexed.value || "").trim()) return { nom: String(indexed.value).trim(), code: undefined };
  return {};
}

/**
 * Modification 4 — Exclusion des archives.
 * Toutes les vues FormSolution renvoient aussi des dossiers archivés :
 * on écarte systématiquement tout enregistrement dont lastUpdate est
 * antérieur à cette date, quelle que soit la période sélectionnée.
 */
const ARCHIVE_CUTOFF = new Date("2025-06-25T00:00:00Z");

function isArchived(row) {
  if (!row || !row.lastUpdate) return false;
  const d = new Date(row.lastUpdate);
  return !isNaN(d.getTime()) && d < ARCHIVE_CUTOFF;
}

function excludeArchives(rows) {
  return (rows || []).filter((row) => !isArchived(row));
}

/** Store global partagé (équivalent allData de dashboardv10) */
const Store = {
  data: {},
  employes: [],
  vehicules: [],
  lastRefresh: null,
  loading: false,
  error: null
};

/**
 * Point 4 — Pagination automatique des vues FormSolution.
 * L'API ne renvoie que PAGE_SIZE enregistrements par appel (paramètres
 * `first`/`max`) ; on boucle jusqu'à récupérer l'intégralité des résultats,
 * en s'appuyant sur l'en-tête `X-Content-Range` (format `.../<total>`)
 * quand il est présent, avec un filet de sécurité sur la taille de page
 * renvoyée pour les vues qui n'exposent pas cet en-tête.
 * FormSolution accepte max=100 depuis octobre 2026 (auparavant > 20 → HTTP 400).
 */
const VIEW_PAGE_SIZE = 100;

/**
 * Plafond GLOBAL de requêtes FormSolution simultanées, toutes vues et
 * toutes pages confondues (CORRECTIF session : ne jamais ouvrir des
 * dizaines de connexions d'un coup). Les pages d'une même vue partent en
 * parallèle dans cette limite — auparavant elles s'enchaînaient une par
 * une, et les 72 pages de voyages_temps_reel faisaient à elles seules
 * ~65 s de chargement.
 */
const MAX_PARALLEL_REQUESTS = 6;
let _activeRequests = 0;
const _requestQueue = [];

function acquireRequestSlot() {
  if (_activeRequests < MAX_PARALLEL_REQUESTS) {
    _activeRequests++;
    return Promise.resolve();
  }
  return new Promise((resolve) => _requestQueue.push(resolve));
}

function releaseRequestSlot() {
  // Le créneau passe directement au suivant en file (le compteur ne
  // redescend pas), sinon un nouvel appel pourrait le prendre entre-temps.
  const next = _requestQueue.shift();
  if (next) next();
  else _activeRequests--;
}

async function fetchViewPage(viewName, filters, first, max = VIEW_PAGE_SIZE) {
  const params = new URLSearchParams(filters);
  params.set("first", first);
  params.set("max", max);
  const url = `${FORMSOLUTION_API_BASE}/rest/view/${viewName}/query?${params}`;
  await acquireRequestSlot();
  try {
    // fetchWithCookies() (session.js) gère déjà le cas 401/403 : elle
    // déconnecte proprement et redirige vers login.html, donc plus besoin
    // de le refaire ici — jamais de header Authorization sur cet appel.
    const resp = await fetchWithCookies(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} – ${viewName}`);
    const data = await resp.json();
    return { data: Array.isArray(data) ? data : [], resp };
  } finally {
    releaseRequestSlot();
  }
}

async function fetchView(viewName, filters = {}) {
  const { data: firstPage, resp } = await fetchViewPage(viewName, filters, 1);
  if (firstPage.length < VIEW_PAGE_SIZE) return firstPage;

  const match = (resp.headers.get("X-Content-Range") || "").match(/\/(\d+)$/);
  if (match) {
    // Total connu dès la 1re page : toutes les pages restantes en parallèle.
    const total = parseInt(match[1], 10);
    const firsts = [];
    for (let first = 1 + VIEW_PAGE_SIZE; first <= total; first += VIEW_PAGE_SIZE) firsts.push(first);
    const pages = await Promise.all(firsts.map((first) => fetchViewPage(viewName, filters, first)));
    return firstPage.concat(...pages.map((p) => p.data));
  }

  // Sans X-Content-Range : pages enchaînées jusqu'à une page incomplète.
  let allResults = firstPage;
  let first = 1;
  while (true) {
    first += VIEW_PAGE_SIZE;
    const { data } = await fetchViewPage(viewName, filters, first);
    allResults = allResults.concat(data);
    if (data.length < VIEW_PAGE_SIZE) break;
  }
  return allResults;
}

/**
 * Vues globales (jamais filtrées par la période) gardées en mémoire entre
 * deux actualisations : seuls les dossiers modifiés depuis la veille
 * (lastUpdate d-1) sont rechargés et fusionnés par uuid. Rechargement
 * complet au-delà de GLOBAL_VIEWS_FULL_RELOAD_MS, ce qui garantit que le
 * delta d-1 couvre toujours l'écart depuis le dernier chargement complet.
 * `administration` n'en fait pas partie : ses lignes n'ont pas d'uuid.
 */
const CACHED_GLOBAL_VIEW_KEYS = ["voyages_temps_reel"];
const GLOBAL_VIEWS_FULL_RELOAD_MS = 30 * 60 * 1000;
const _globalViewCache = {};

/**
 * Après une modification de dossier faite depuis le Monitor (dossier-edit.js) :
 * la tâche SetValue ne change pas lastUpdate, le delta d-1 ne la verrait pas.
 * Les caches sont vidés pour que le rechargement relise tout.
 */
function invalidateViewCaches() {
  _periodCache.clear();
  Object.keys(_globalViewCache).forEach((k) => delete _globalViewCache[k]);
}

async function fetchCachedGlobalView(key, viewName) {
  const cached = _globalViewCache[key];
  if (cached && Date.now() - cached.loadedAt < GLOBAL_VIEWS_FULL_RELOAD_MS) {
    const delta = await fetchView(viewName, { lastUpdate: "d-1,*" });
    delta.forEach((row) => cached.rowsByUuid.set(row.uuid, row));
    return Array.from(cached.rowsByUuid.values());
  }
  const loadedAt = Date.now();
  const rows = await fetchView(viewName, {});
  _globalViewCache[key] = { rowsByUuid: new Map(rows.map((row) => [row.uuid, row])), loadedAt };
  return rows;
}

/**
 * KPI stock cuves : requête nommée liste_des_cuves (rest/execute). Réponse
 * { columns: [{ name, type }], results: [[valeurs…]] } convertie en objets
 * { id, quantite, stock_fermeture, qte_ordonnee_consommee, vanne, capacite,
 * updated } — une ligne par cuve (CUVE20M3, CUVE30M3, FUTS).
 */
const LISTE_CUVES_MAX_ROWS = 50;

/** Réponse rest/execute { columns: [{ name }], results: [[…]] } → objets. */
async function fetchExecuteRows(path, label) {
  await acquireRequestSlot();
  try {
    const resp = await fetchWithCookies(`${FORMSOLUTION_API_BASE}/rest/execute/${path}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} – ${label}`);
    const data = await resp.json();
    if (!data || !Array.isArray(data.results)) throw new Error(`Réponse inattendue – ${label}`);
    const names = (Array.isArray(data.columns) ? data.columns : []).map((c) => c.name);
    return data.results.map((values) => Object.fromEntries(names.map((name, i) => [name, values[i]])));
  } finally {
    releaseRequestSlot();
  }
}

async function fetchListeCuves(queryName) {
  return fetchExecuteRows(`default/${queryName}?firstrow=1&maxrows=${LISTE_CUVES_MAX_ROWS}`, queryName);
}

/**
 * Référentiels du Monitor, lus directement dans les tables FormSolution (et
 * non plus dans la vue administration) : parc de véhicules et personnel.
 * Ils alimentent Store.vehicules / Store.employes, donc l'onglet
 * Exploitation, le Tableau de bord, les alertes, les tableaux Employés et
 * Véhicules et les classements. Jamais filtrés par la période.
 */
const REFERENTIEL_TABLES = { vehicules: "jtrucks_vehicules", employes: "jtrucks_employes" };
// gm refuse les pages trop grandes (constaté au-delà de 1000 lignes) : lecture par pages.
const TABLE_PAGE_ROWS = 1000;
const TABLE_MAX_PAGES = 50;

async function fetchTableRows(table) {
  const rows = [];
  for (let page = 0; page < TABLE_MAX_PAGES; page++) {
    const first = page * TABLE_PAGE_ROWS + 1;
    const chunk = await fetchExecuteRows(`_/data/public/${table}?firstrow=${first}&maxrows=${TABLE_PAGE_ROWS}`, table);
    rows.push(...chunk);
    if (chunk.length < TABLE_PAGE_ROWS) return rows.map(blankNulls);
  }
  throw new Error(`${table} : plus de ${TABLE_MAX_PAGES * TABLE_PAGE_ROWS} lignes`);
}

/** Les colonnes vides des tables arrivent à null ; le Monitor attend "". */
function blankNulls(row) {
  const out = {};
  Object.entries(row).forEach(([k, v]) => {
    out[k] = v === null || v === undefined ? "" : v;
  });
  return out;
}

/**
 * CORRECTIF session — verrou anti-concurrence (promesse partagée) : si un
 * refreshAll() est déjà en cours (double-clic sur "Actualiser",
 * changement de période pendant un chargement, plusieurs onglets
 * déclenchant un rafraîchissement en même temps…), les appels suivants
 * réutilisent la MÊME promesse au lieu de relancer un second lot complet
 * de requêtes vers FormSolution en parallèle du premier.
 */
let _refreshInFlight = null;
let _refreshInFlightKey = null;
// Changement de période PENDANT un chargement : réutiliser le chargement
// en cours afficherait la période choisie avec les données de l'ancienne.
// Un seul rechargement est alors mis en file, lancé à la fin du chargement
// en cours avec la période active à ce moment-là.
let _refreshQueued = null;

function currentPeriodKey() {
  return JSON.stringify([
    PeriodState.label,
    PeriodState.currentDays,
    PeriodState.customFrom,
    PeriodState.customTo
  ]);
}

/**
 * Cache des chargements par période : revenir sur une période déjà chargée
 * depuis moins de PERIOD_CACHE_TTL_MS s'affiche instantanément, sans requête.
 * « Actualiser » et le rafraîchissement automatique passent { force: true }.
 * Un chargement partiel (vue en échec) n'est jamais mis en cache.
 */
const PERIOD_CACHE_TTL_MS = 5 * 60 * 1000;
const PERIOD_CACHE_MAX = 8;
const _periodCache = new Map();

function _cachePeriod(key) {
  _periodCache.delete(key);
  _periodCache.set(key, {
    data: Store.data,
    employes: Store.employes,
    vehicules: Store.vehicules,
    at: Store.lastRefresh
  });
  while (_periodCache.size > PERIOD_CACHE_MAX) _periodCache.delete(_periodCache.keys().next().value);
}

function _restorePeriodFromCache(key) {
  const c = _periodCache.get(key);
  if (!c) return false;
  if (Date.now() - c.at.getTime() > PERIOD_CACHE_TTL_MS) {
    _periodCache.delete(key);
    return false;
  }
  Store.data = c.data;
  Store.employes = c.employes;
  Store.vehicules = c.vehicules;
  Store.lastRefresh = c.at;
  Store.failedViews = typeof FacturesState !== "undefined" && !FacturesState.loaded ? [MODULE_LABELS.factures] : [];
  Store.error = null;
  Store.loading = false;
  // Factures du Monitor : état courant (émissions, paiements depuis la mise en cache).
  if (typeof fmSyncStore === "function") fmSyncStore();
  document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  LoadingUI.stop();
  return true;
}

async function refreshAll({ force = false } = {}) {
  const key = currentPeriodKey();
  if (!force && !_refreshInFlight && _restorePeriodFromCache(key)) return Store;
  if (_refreshInFlight) {
    if (key === _refreshInFlightKey) return _refreshInFlight;
    if (!_refreshQueued) {
      _refreshQueued = _refreshInFlight
        .catch(() => {})
        .then(() => {
          _refreshQueued = null;
          return refreshAll({ force });
        });
    }
    return _refreshQueued;
  }
  _refreshInFlightKey = key;
  LoadingUI.start(); // skeleton (1er chargement) ou grisé (rechargement) — voir loading.js
  _refreshInFlight = _refreshAllImpl().finally(() => {
    _refreshInFlight = null;
    // Un rechargement est en file (changement de période) : l'interface reste en chargement.
    if (!_refreshQueued) LoadingUI.stop();
  });
  return _refreshInFlight;
}

/**
 * Charge toutes les vues en parallèle (requêtes plafonnées globalement,
 * cf. MAX_PARALLEL_REQUESTS), extrait/déduplique employés & véhicules.
 */
async function _refreshAllImpl() {
  Store.loading = true;
  Store.error = null;

  const startKey = currentPeriodKey();
  const filter = getDateFilter();
  // Évolution du KPI Finance (caPrevisionnel = montant total des commandes,
  // vue commande) : commandes de la période précédente, bornée côté serveur.
  const previousFilter = getPreviousPeriodFilter();
  // Rapport de consommation carburant (date d'exécution) : même vue que
  // carburation, fenêtre lastUpdate sans borne de fin. Quand la période se
  // termine aujourd'hui, c'est le même filtre : on réutilise carburation.
  const executionSameAsPeriod = PeriodState.endDays === null;
  const entries = [
    ...Object.entries(VIEWS),
    ["commandes_extended", VIEWS.commandes],
    ["carburation_execution", VIEWS.carburation]
  ];

  // Référentiels (tables) chargés en même temps que les vues.
  const referentiels = Promise.allSettled([
    fetchTableRows(REFERENTIEL_TABLES.vehicules),
    fetchTableRows(REFERENTIEL_TABLES.employes)
  ]);
  // Factures du Monitor (factures-metrics.js), relues si elles datent de plus d'une minute.
  const facturesMonitor = typeof fmLoadForStore === "function" ? fmLoadForStore().then(() => true, (e) => { console.warn("Erreur factures:", e); return false; }) : Promise.resolve(true);

  try {
    const results = await Promise.allSettled(
      entries.map(([key, name]) => {
        // Vues jamais filtrées par la période. Administration : dossiers
        // (générateur de rapports ; véhicules et personnel viennent des tables). Voyages temps réel : exception Exploitation. Factures_global :
        // exclusion des voyages déjà facturés. Cuves : KPI de stock (état
        // courant des cuves, liste_des_cuves), cf. getStockCarburant().
        if (CACHED_GLOBAL_VIEW_KEYS.includes(key)) return fetchCachedGlobalView(key, name);
        if (key === "cuves") return fetchListeCuves(name);
        if (key === "administration") return fetchView(name, {});
        if (key === "commandes_extended") return fetchView(name, previousFilter);
        if (key === "carburation_execution") {
          return executionSameAsPeriod ? Promise.resolve(null) : fetchView(name, getExecutionWindowFilter());
        }
        return fetchView(name, filter);
      })
    );

    // Toutes les vues en échec = problème réseau/serveur : vraie erreur (et non
    // un tableau de bord « vide » affiché comme à jour).
    if (results.every((r) => r.status === "rejected")) {
      throw new Error("Le serveur FormSolution ne répond pas. Vérifiez votre connexion puis réessayez.");
    }
    // Échecs partiels : on garde les sections qui ont répondu et on signale les autres.
    // (commandes_extended — période précédente du KPI Finance — n'est pas
    // signalée : en échec, elle reste vide.)
    const [vehiculesRes, employesRes] = await referentiels;
    // Échec d'une des tables : signalé comme le module Administration (dont
    // dépendent les blocs véhicules / personnel, cf. data-source).
    const referentielsFailed = vehiculesRes.status === "rejected" || employesRes.status === "rejected";
    const facturesFailed = !(await facturesMonitor);
    const failedLabels = [
      ...new Set(
        entries
          .filter(([key], idx) => key !== "commandes_extended" && results[idx].status === "rejected")
          .map(([key]) => MODULE_LABELS[key] || key)
          .concat(referentielsFailed ? [MODULE_LABELS.administration] : [])
          .concat(facturesFailed ? [MODULE_LABELS.factures] : [])
      )
    ];

    const next = {};
    entries.forEach(([key, name], idx) => {
      const res = results[idx];
      if (res.status === "fulfilled" && Array.isArray(res.value)) {
        const tagged = res.value
          .map((raw) => normalizeRow(name, raw))
          .filter(Boolean)
          .map((row) => ({
            ...row,
            _module: MODULE_LABELS[key] || key,
            _source: key
          }));
        // Pipeline unique : filtre de période déjà appliqué côté serveur
        // (lastUpdate, seul champ de référence) → on retire uniquement les archives.
        next[key] = excludeArchives(tagged);
      } else {
        next[key] = [];
        if (res.status === "rejected") {
          console.warn(`Erreur ${key}:`, res.reason);
        }
      }
    });

    if (executionSameAsPeriod) next.carburation_execution = next.carburation;

    // Période changée en cours de route : un rechargement est déjà en file
    // (refreshAll), inutile d'afficher brièvement des données périmées.
    if (_refreshQueued && currentPeriodKey() !== startKey) return Store;

    Store.data = next;
    applyReferentiels(vehiculesRes, employesRes);
    if (typeof fmSyncStore === "function") fmSyncStore();
    Store.lastRefresh = new Date();
    Store.failedViews = failedLabels;
    Store.loading = false;
    // Factures du Monitor illisibles seules : la période reste en cache (elles sont
    // relues au prochain chargement réseau et recalculées à la restauration).
    if (!failedLabels.filter((l) => l !== MODULE_LABELS.factures).length) _cachePeriod(startKey);

    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
    return Store;
  } catch (err) {
    Store.loading = false;
    Store.error = err;
    console.error(err);
    document.dispatchEvent(
      new CustomEvent("jtrucks:data-error", { detail: err })
    );
    throw err;
  }
}

/**
 * Store.vehicules / Store.employes depuis les tables jtrucks_vehicules et
 * jtrucks_employes (clés primaires immatriculation / matricule : pas de
 * doublons à fusionner). Table en échec : on garde le dernier chargement
 * réussi plutôt que de vider le parc ou le personnel ; l'échec est signalé
 * (module Administration).
 */
function applyReferentiels(vehiculesRes, employesRes) {
  if (vehiculesRes.status === "fulfilled") Store.vehicules = vehiculesRes.value;
  else console.warn(`Erreur ${REFERENTIEL_TABLES.vehicules}:`, vehiculesRes.reason);
  if (employesRes.status === "fulfilled") Store.employes = employesRes.value;
  else console.warn(`Erreur ${REFERENTIEL_TABLES.employes}:`, employesRes.reason);
}

function getAllVoyages() {
  return Store.data.voyages_periode || [];
}
