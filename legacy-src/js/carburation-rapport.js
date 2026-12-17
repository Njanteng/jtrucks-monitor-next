/**
 * ══════════════════════════════════════════════════════════════════
 * Rapport de consommation carburant : calcul (KPI Carburation et jeux
 * de données « Ordres servis », « Passages pompe », « Fiches route » du
 * générateur de rapports, report-builder.js)
 * ══════════════════════════════════════════════════════════════════
 * Lignes produites :
 *   - DÉTAIL POMPE : une ligne par passage à la pompe du parc
 *     (carburation.Execution, carburation.Execution2) ;
 *   - DÉTAIL ROUTE : une ligne par fiche de consommation en route
 *     (carburation.Fiches : partenaire, date, quantite, lieu) ;
 *   - ORDRES : une ligne par ordre ayant au moins une consommation dans la
 *     période (ordonné / pompe / route / écart / rapprochement) ;
 *   - VÉHICULES : totaux par véhicule (plaque normalisée).
 *
 * Regroupement par DATE D'EXÉCUTION : un passage pompe ou une fiche route
 * compte dans la période de SA date (Execution.date, Fiches[].date). Les
 * totaux d'un ordre ne reprennent que ses consommations de la période, si
 * bien que la somme des ordres = somme des détails = « Volume Consommé ».
 *
 * Litres servis = champ « consommation » du passage (jamais le compteur ni
 * la quantité ordonnée) ; à défaut « consommation_vanne », puis le compteur
 * (index après − index avant) s'il est cohérent.
 *
 * Source : Store.data.carburation_execution (dossiers modifiés depuis le
 * début de la période, sans borne de fin — getExecutionWindowFilter()).
 */

/** Date locale → "AAAA-MM-JJ". */
function rapportDateKey(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** "AAAA-MM-JJ…" → "AAAA-MM-JJ" (ou "" si absent). */
function rapportIsoDay(value) {
  const m = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

/** "AAAA-MM-JJ" → "JJ/MM/AAAA" (format des tableaux, reconnu comme date par l'export Excel). */
function rapportFrDate(isoDay) {
  const m = String(isoDay || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** Bornes "AAAA-MM-JJ" incluses de la période active (mêmes jours que les graphiques). */
function getRapportPeriodBounds() {
  const { start, end } = getPeriodCalendarRange();
  return { from: rapportDateKey(start), to: rapportDateKey(end) };
}

/**
 * Plaque normalisée : majuscules, sans espaces ni tirets, puis
 * « LETTRES CHIFFRES LETTRES » (ex. "lttr386az", "LTTR-386 AZ" → "LTTR 386 AZ").
 * Une plaque d'un autre format est seulement mise en majuscules sans espaces.
 */
function normalizePlaque(value) {
  const compact = stripAccents(String(value || "")).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!compact) return "";
  const m = compact.match(/^([A-Z]+)(\d+)([A-Z]+)$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : compact;
}

/** Nombre lu dans un champ FormSolution, ou null s'il est vide. */
function rapportNumber(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = parseAmount(value);
  return Number.isFinite(n) ? n : null;
}

function rapportIsTrue(value) {
  return value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "oui";
}

/** Litres selon les compteurs : (après − avant) de la pompe 1 + de la pompe 2. */
function rapportCompteurLitres(execution) {
  const diff = (pompe) => {
    const avant = rapportNumber(pompe && pompe.index_avant);
    const apres = rapportNumber(pompe && pompe.index_apres);
    if (avant === null || apres === null) return null;
    return apres - avant;
  };
  const p1 = diff(execution.Pompe1);
  const p2 = diff(execution.Pompe2);
  if (p1 === null && p2 === null) return null;
  return (p1 || 0) + (p2 || 0);
}

/**
 * Passage à la pompe (bloc Execution / Execution2) → ligne du détail pompe,
 * ou null si le passage n'a pas eu lieu (aucune date, ou rejeté sans litre).
 */
function buildPassagePompe(dossier, execution, numero) {
  if (!execution || typeof execution !== "object") return null;
  const date = rapportIsoDay(execution.date);
  if (!date) return null;

  const compteur = rapportCompteurLitres(execution);
  const compteurCoherent = compteur !== null && compteur > 0 && rapportNumber(execution.Pompe1 && execution.Pompe1.index_apres) > 0;
  const vanne = rapportIsTrue(execution.vanne);

  let litres = rapportNumber(execution.consommation);
  let origine = "Consommation (pompe)";
  if (litres === null) {
    litres = rapportNumber(execution.consommation_vanne);
    origine = "Consommation vanne";
  }
  if (litres === null && compteurCoherent) {
    litres = compteur;
    origine = "Compteur (consommation vide)";
  }
  if (litres === null) litres = 0;
  if (rapportIsTrue(execution.rejet) && litres === 0) return null;

  let controle;
  if (vanne) controle = "Servi par la vanne (hors compteur)";
  else if (!compteurCoherent) controle = "Compteur incohérent ou absent";
  else if (compteur !== litres) controle = "Écart servi / compteur";
  else controle = "OK";

  const ordre = dossier.name || "";
  return {
    id_ligne: `${ordre}-P${numero}`,
    ordre,
    passage: numero,
    date: rapportFrDate(date),
    _date: date,
    vehicule: normalizePlaque(getNestedValue(dossier, "carburation.Demande.vehicule") || dossier.Immatriculation),
    executant: execution.executant || "",
    origine,
    index_avant: rapportNumber(execution.Pompe1 && execution.Pompe1.index_avant),
    index_apres: rapportNumber(execution.Pompe1 && execution.Pompe1.index_apres),
    litres_compteur: compteur,
    litres,
    controle,
    reservoir_principal: rapportNumber(execution.reservoir_principal),
    reservoir_secours: rapportNumber(execution.reservoir_secours),
    observations: execution.observations || ""
  };
}

/** Fiches route d'un dossier → lignes du détail route. */
function buildFichesRoute(dossier) {
  const fiches = getNestedValue(dossier, "carburation.Fiches");
  if (!Array.isArray(fiches)) return [];
  const ordre = dossier.name || "";
  const dateOrdre = rapportIsoDay(getNestedValue(dossier, "carburation.Demande.date"));
  const vehicule = normalizePlaque(getNestedValue(dossier, "carburation.Demande.vehicule") || dossier.Immatriculation);
  return fiches
    .filter((f) => f && typeof f === "object")
    .map((fiche, i) => {
      const date = rapportIsoDay(fiche.date);
      const jours =
        date && dateOrdre ? Math.round((localDateFromIso(date) - localDateFromIso(dateOrdre)) / 86400000) : null;
      let controle = "OK";
      if (!date || !fiche.partenaire) controle = "Fiche incomplète";
      else if (jours !== null && jours < 0) controle = "Fiche avant l'ordre";
      return {
        id_ligne: `${ordre}-R${String(i + 1).padStart(2, "0")}`,
        ordre,
        numero: i + 1,
        date: rapportFrDate(date),
        _date: date,
        vehicule,
        partenaire: fiche.partenaire || "",
        lieu: fiche.lieu || "",
        litres: rapportNumber(fiche.quantite) || 0,
        date_ordre: rapportFrDate(dateOrdre),
        jours_ordre_fiche: jours,
        controle
      };
    });
}

function rapportRapprochement(ordonne, servi) {
  if (servi === ordonne) return "Rapproché";
  return servi < ordonne ? "Servi < ordonné" : "Servi > ordonné";
}

/**
 * Rapport de consommation de la période active.
 * @returns {{from, to, pompe, route, ordres, vehicules, totaux}}
 */
function buildRapportConsommation(dossiers = Store.data.carburation_execution || Store.data.carburation || []) {
  const { from, to } = getRapportPeriodBounds();
  const inPeriod = (line) => line._date >= from && line._date <= to;

  const pompe = [];
  const route = [];
  const ordres = [];

  dossiers.forEach((dossier) => {
    if (!dossier || !dossier.carburation) return;
    const c = dossier.carburation;
    const passages = [buildPassagePompe(dossier, c.Execution, 1), buildPassagePompe(dossier, c.Execution2, 2)]
      .filter(Boolean)
      .filter(inPeriod);
    const fiches = buildFichesRoute(dossier).filter(inPeriod);
    if (!passages.length && !fiches.length) return;
    pompe.push(...passages);
    route.push(...fiches);

    const ordonne = rapportNumber(getNestedValue(c, "Demande.quantite")) || 0;
    const litresPompe = passages.reduce((s, p) => s + p.litres, 0);
    const litresRoute = fiches.reduce((s, f) => s + f.litres, 0);
    const servi = litresPompe + litresRoute;
    const plaqueOrigine = getNestedValue(c, "Demande.vehicule") || dossier.Immatriculation || "";
    ordres.push({
      ordre: dossier.name || "",
      voyage: getNestedValue(c, "Demande.numero_voyage") || "",
      date_ordre: rapportFrDate(rapportIsoDay(getNestedValue(c, "Demande.date"))),
      vehicule: normalizePlaque(plaqueOrigine),
      statut: c.statut || dossier.statut || "",
      lieu: getNestedValue(c, "Demande.lieu") || "",
      motif: getNestedValue(c, "Demande.motif") || "",
      ordonne,
      pompe: litresPompe,
      route: litresRoute,
      servi,
      ecart: ordonne - servi,
      rapprochement: rapportRapprochement(ordonne, servi),
      plaque_origine: plaqueOrigine,
      demandeur: getNestedValue(c, "Demande.demandeur") || "",
      client: getNestedValue(c, "Demande.client") || "",
      destination: getNestedValue(c, "Demande.destination") || ""
    });
  });

  const byDate = (a, b) => (a._date < b._date ? -1 : a._date > b._date ? 1 : a.id_ligne < b.id_ligne ? -1 : 1);
  pompe.sort(byDate);
  route.sort(byDate);
  ordres.sort((a, b) => (a.ordre < b.ordre ? -1 : 1));

  const vehMap = new Map();
  ordres.forEach((o) => {
    const key = o.vehicule || "Non renseigné";
    const v = vehMap.get(key) || { vehicule: key, nb_ordres: 0, ordonne: 0, pompe: 0, route: 0, servi: 0, ecart: 0 };
    v.nb_ordres++;
    v.ordonne += o.ordonne;
    v.pompe += o.pompe;
    v.route += o.route;
    v.servi += o.servi;
    v.ecart += o.ecart;
    vehMap.set(key, v);
  });
  const vehicules = [...vehMap.values()].sort((a, b) => b.servi - a.servi);

  const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const totaux = {
    nb_ordres: ordres.length,
    nb_voyages: new Set(ordres.map((o) => o.voyage).filter(Boolean)).size,
    nb_vehicules: vehicules.length,
    nb_passages: pompe.length,
    nb_fiches: route.length,
    ordonne: sum(ordres, "ordonne"),
    pompe: sum(pompe, "litres"),
    route: sum(route, "litres"),
    servi: sum(pompe, "litres") + sum(route, "litres"),
    ecart: sum(ordres, "ecart")
  };
  return { from, to, pompe, route, ordres, vehicules, totaux };
}

/* ───────── Champs des jeux dérivés (générateur de rapports, drill-down KPI) ───────── */

const RAPPORT_CONSO_ORDRES_COLUMNS = [
  { key: "ordre", label: "N° Carburation", type: "ref" },
  { key: "voyage", label: "N° Voyage", type: "mono" },
  { key: "date_ordre", label: "Date de l'ordre", type: "mono" },
  { key: "vehicule", label: "Véhicule" },
  { key: "statut", label: "Statut", type: "badge" },
  { key: "lieu", label: "Lieu prévu" },
  { key: "motif", label: "Motif" },
  { key: "ordonne", label: "Litres ordonnés", type: "litres" },
  { key: "pompe", label: "Litres pompe", type: "litres" },
  { key: "route", label: "Litres route", type: "litres" },
  { key: "servi", label: "Total servi", type: "litres" },
  { key: "ecart", label: "Écart (ordonné − servi)", type: "litres" },
  { key: "rapprochement", label: "Rapprochement" },
  { key: "plaque_origine", label: "Plaque d'origine" },
  { key: "demandeur", label: "Demandeur" },
  { key: "client", label: "Client" },
  { key: "destination", label: "Itinéraire" }
];

const RAPPORT_CONSO_POMPE_COLUMNS = [
  { key: "id_ligne", label: "ID ligne", type: "mono" },
  { key: "ordre", label: "N° Carburation", type: "ref" },
  { key: "passage", label: "N° passage", type: "number" },
  { key: "date", label: "Date du passage", type: "mono" },
  { key: "vehicule", label: "Véhicule" },
  { key: "executant", label: "Exécutant" },
  { key: "litres", label: "Litres servis", type: "litres" },
  { key: "index_avant", label: "Compteur avant", type: "number" },
  { key: "index_apres", label: "Compteur après", type: "number" },
  { key: "litres_compteur", label: "Litres selon compteur", type: "number" },
  { key: "controle", label: "Contrôle du compteur" },
  { key: "origine", label: "Origine de la quantité" },
  { key: "reservoir_principal", label: "Réservoir principal", type: "litres" },
  { key: "reservoir_secours", label: "Réservoir secours", type: "litres" },
  { key: "observations", label: "Observation du pompiste" }
];

const RAPPORT_CONSO_ROUTE_COLUMNS = [
  { key: "id_ligne", label: "ID ligne", type: "mono" },
  { key: "ordre", label: "N° Carburation", type: "ref" },
  { key: "numero", label: "N° fiche dans l'ordre", type: "number" },
  { key: "date", label: "Date de la fiche", type: "mono" },
  { key: "vehicule", label: "Véhicule" },
  { key: "partenaire", label: "Partenaire (station)" },
  { key: "lieu", label: "Lieu" },
  { key: "litres", label: "Litres", type: "litres" },
  { key: "date_ordre", label: "Date de l'ordre", type: "mono" },
  { key: "jours_ordre_fiche", label: "Jours entre ordre et fiche", type: "number" },
  { key: "controle", label: "Contrôle" }
];

const RAPPORT_CONSO_VEHICULES_COLUMNS = [
  { key: "vehicule", label: "Véhicule" },
  { key: "nb_ordres", label: "Nb ordres", type: "number" },
  { key: "ordonne", label: "Litres ordonnés", type: "litres" },
  { key: "pompe", label: "Litres pompe", type: "litres" },
  { key: "route", label: "Litres route", type: "litres" },
  { key: "servi", label: "Total servi", type: "litres" },
  { key: "ecart", label: "Écart (ordonné − servi)", type: "litres" }
];

/** Ligne affichée : nombres formatés (fr-FR), le reste tel quel. */
function formatRapportConsoRow(row, columns) {
  const out = {};
  columns.forEach((c) => {
    const v = row[c.key];
    if (c.type === "litres" || c.type === "number") {
      out[c.key] = v === null || v === undefined ? "—" : formatNumber(v, 0);
    } else {
      out[c.key] = v === "" || v === null || v === undefined ? "—" : v;
    }
  });
  return out;
}
