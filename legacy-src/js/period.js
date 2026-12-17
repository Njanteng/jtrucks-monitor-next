/**
 * JTrucks Monitor — État & filtre de période globale
 * Logique alignée sur dashboardv10 (currentDays, isTodayMode, getDateFilter)
 * branchée sur le sélecteur topbar du prompt 1.
 */

const PeriodState = {
  currentDays: 0,
  isTodayMode: true,
  // Période d'un seul jour : 0 = aujourd'hui, 1 = hier, null sinon. Le
  // filtre serveur `d-N,*` va toujours jusqu'à maintenant : pour "Hier",
  // c'est ce décalage qui permet d'écarter les données du jour côté client.
  dayOffset: 0,
  // Borne de fin du filtre serveur, en jours avant aujourd'hui : null = fin
  // indéterminée (*), sinon d-endDays (ex. 1 pour "Hier" → d-1,d-1).
  endDays: null,
  label: "Aujourd'hui",
  customFrom: null,
  customTo: null
};

/**
 * Valeur d'un filtre lastUpdate FormSolution : d-start,d-end (bornes
 * incluses, en jours avant aujourd'hui) ; end null → "*" (indéterminée).
 * Ex. d-0,* aujourd'hui ; d-1,d-1 hier ; d-69,d-50 du 01/10 au 20/10.
 */
function lastUpdateRange(start, end) {
  return `d-${start},${end === null || end === undefined ? "*" : `d-${end}`}`;
}

/**
 * Filtre serveur de la période active : toute la période est bornée côté
 * serveur, aucun filtre de dates côté client. Toujours un filtre (jamais {}) :
 * même en mode "Aujourd'hui", lastUpdate = 'd-0,*'.
 */
function getDateFilter() {
  return { lastUpdate: lastUpdateRange(PeriodState.currentDays, PeriodState.endDays) };
}

/**
 * Filtre serveur de la période précédente : même nombre de jours, juste
 * avant le début de la période active (une fin indéterminée compte jusqu'à
 * aujourd'hui). Ex. Aujourd'hui → d-1,d-1 ; Hier → d-2,d-2 ;
 * 01/10 → 20/10 (d-69,d-50) → d-89,d-70.
 */
function getPreviousPeriodFilter() {
  const start = PeriodState.currentDays;
  const end = PeriodState.endDays ?? 0;
  const length = Math.max(1, start - end + 1);
  return { lastUpdate: lastUpdateRange(start + length, start + 1) };
}

/**
 * Filtre serveur du rapport de consommation carburant (regroupé par date
 * d'exécution) : dossiers modifiés depuis le début de la période, sans borne
 * de fin. Un passage pompe ou une fiche route est toujours enregistré avant
 * la dernière modification du dossier (lastUpdate >= date d'exécution), mais
 * un dossier exécuté dans la période peut avoir été modifié après sa fin.
 */
function getExecutionWindowFilter() {
  return { lastUpdate: lastUpdateRange(PeriodState.currentDays, null) };
}

/** Jours écoulés depuis une date (minuit local) jusqu'à maintenant */
function daysSince(date) {
  const now = new Date();
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = now - start;
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

function startOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function startOfQuarter(d = new Date()) {
  const q = Math.floor(d.getMonth() / 3) * 3;
  return new Date(d.getFullYear(), q, 1);
}

/** Dernier jour du trimestre (31 mars, 30 juin, 30 sept. ou 31 déc.), quel que soit le mois courant. */
function endOfQuarter(d = new Date()) {
  const start = startOfQuarter(d);
  return new Date(start.getFullYear(), start.getMonth() + 3, 0);
}

function startOfSemester(d = new Date()) {
  const m = d.getMonth() < 6 ? 0 : 6;
  return new Date(d.getFullYear(), m, 1);
}

function startOfYear(d = new Date()) {
  return new Date(d.getFullYear(), 0, 1);
}

/**
 * Mappe un libellé du sélecteur topbar → PeriodState.
 * @returns {boolean} true si l'état a changé
 */
function setPeriodFromLabel(label, customFrom, customTo) {
  PeriodState.label = label;
  PeriodState.customFrom = customFrom || null;
  PeriodState.customTo = customTo || null;
  PeriodState.isTodayMode = false;
  PeriodState.dayOffset = null;
  PeriodState.endDays = null;

  const now = new Date();

  switch (label) {
    case "Aujourd'hui":
      PeriodState.isTodayMode = true;
      PeriodState.dayOffset = 0;
      PeriodState.currentDays = 0;
      break;
    case "Hier":
      // d-1,d-1 : hier seul, borné côté serveur.
      PeriodState.dayOffset = 1;
      PeriodState.currentDays = 1;
      PeriodState.endDays = 1;
      break;
    case "7 derniers jours":
      // d-6,* : aujourd'hui + les 6 jours précédents (7 jours, comme le libellé).
      PeriodState.currentDays = 6;
      break;
    case "30 derniers jours":
      // d-29,* : aujourd'hui + les 29 jours précédents (30 jours).
      PeriodState.currentDays = 29;
      break;
    case "Cette semaine": {
      // Depuis le lundi de la semaine (même début que getPeriodRange()).
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
      PeriodState.currentDays = daysSince(monday);
      break;
    }
    case "Ce mois":
      PeriodState.currentDays = daysSince(startOfMonth(now));
      break;
    case "Ce trimestre":
      PeriodState.currentDays = daysSince(startOfQuarter(now));
      break;
    case "Ce semestre":
      PeriodState.currentDays = daysSince(startOfSemester(now));
      break;
    case "Cette année":
      PeriodState.currentDays = daysSince(startOfYear(now));
      break;
    default: {
      // Personnalisé "YYYY-MM-DD → YYYY-MM-DD" (dates locales) ou libellé libre.
      // Début d-(jours depuis "du") ; fin d-(jours depuis "au"), ou * si
      // "au" est aujourd'hui ou plus tard. Ex. 01/10 → 20/10 le 09/12 : d-69,d-50.
      const from = customFrom && customTo ? localDateFromIso(customFrom) : null;
      const to = from ? localDateFromIso(customTo) : null;
      if (from && to) {
        PeriodState.currentDays = daysSince(from);
        const endDays = daysSince(to);
        PeriodState.endDays = endDays > 0 ? endDays : null;
      } else {
        PeriodState.currentDays = 6; // comme "7 derniers jours"
      }
      break;
    }
  }

  return true;
}

function getPeriodLabel() {
  return PeriodState.label;
}

/**
 * Libellé de période des graphiques du Dashboard, synchronisé avec le filtre
 * global (PeriodState) — aucune période codée en dur. Personnalisé → plage
 * de dates exacte ; "Ce mois" → "Août 2026" ; "Cette année" → "Année 2026" ;
 * les autres cas renvoient le libellé du filtre ("7 derniers jours",
 * "30 derniers jours", "Aujourd'hui", "Hier", "Cette semaine"…).
 */
function getChartPeriodLabel(now = new Date()) {
  if (PeriodState.customFrom && PeriodState.customTo) {
    const from = localDateFromIso(PeriodState.customFrom);
    const to = localDateFromIso(PeriodState.customTo);
    if (from && to) return `Du ${formatPeriodDate(from)} au ${formatPeriodDate(to)}`;
  }
  switch (PeriodState.label) {
    case "Ce mois": {
      const m = now.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
      return m.charAt(0).toUpperCase() + m.slice(1);
    }
    case "Cette année":
      return `Année ${now.getFullYear()}`;
    default:
      return PeriodState.label;
  }
}

function localDateFromIso(iso) {
  const parts = String(iso || "").split("-").map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? new Date(parts[0], parts[1] - 1, parts[2]) : null;
}

function formatPeriodDate(date, long = false) {
  return date.toLocaleDateString("fr-FR", long
    ? { day: "numeric", month: "long", year: "numeric" }
    : { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Libellé humain, inclusif et synchronisé avec le filtre global. */
function getPeriodDisplayLabel(now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const range = (from, to = end) => `Du ${formatPeriodDate(from)} au ${formatPeriodDate(to)}`;
  const subtract = (days) => new Date(end.getFullYear(), end.getMonth(), end.getDate() - days);

  if (PeriodState.customFrom && PeriodState.customTo) {
    const from = localDateFromIso(PeriodState.customFrom);
    const to = localDateFromIso(PeriodState.customTo);
    if (from && to) return range(from, to);
  }
  switch (PeriodState.label) {
    case "Aujourd'hui": return formatPeriodDate(end, true);
    case "Hier": return formatPeriodDate(subtract(1), true);
    case "7 derniers jours": return range(subtract(6));
    case "30 derniers jours": return range(subtract(29));
    case "Cette semaine": {
      const day = (end.getDay() + 6) % 7;
      return range(subtract(day), new Date(end.getFullYear(), end.getMonth(), end.getDate() + (6 - day)));
    }
    case "Ce mois": return range(startOfMonth(end), new Date(end.getFullYear(), end.getMonth() + 1, 0));
    case "Ce trimestre": return range(startOfQuarter(end), endOfQuarter(end));
    case "Ce semestre": return range(startOfSemester(end), new Date(end.getFullYear(), startOfSemester(end).getMonth() + 6, 0));
    case "Cette année": return range(startOfYear(end), new Date(end.getFullYear(), 11, 31));
    default: return PeriodState.label;
  }
}

/**
 * Plage {from, to} (dates locales) de la période sélectionnée ; from = to pour un seul jour.
 * Mêmes bornes que getPeriodDisplayLabel() (un test vérifie leur cohérence). null si inconnue.
 */
function getPeriodRange(now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const subtract = (days) => new Date(end.getFullYear(), end.getMonth(), end.getDate() - days);
  if (PeriodState.customFrom && PeriodState.customTo) {
    const from = localDateFromIso(PeriodState.customFrom);
    const to = localDateFromIso(PeriodState.customTo);
    if (from && to) return { from, to };
  }
  switch (PeriodState.label) {
    case "Aujourd'hui": return { from: end, to: end };
    case "Hier": return { from: subtract(1), to: subtract(1) };
    case "7 derniers jours": return { from: subtract(6), to: end };
    case "30 derniers jours": return { from: subtract(29), to: end };
    case "Cette semaine": {
      const day = (end.getDay() + 6) % 7;
      return { from: subtract(day), to: new Date(end.getFullYear(), end.getMonth(), end.getDate() + (6 - day)) };
    }
    case "Ce mois": return { from: startOfMonth(end), to: new Date(end.getFullYear(), end.getMonth() + 1, 0) };
    case "Ce trimestre": return { from: startOfQuarter(end), to: endOfQuarter(end) };
    case "Ce semestre": return { from: startOfSemester(end), to: new Date(end.getFullYear(), startOfSemester(end).getMonth() + 6, 0) };
    case "Cette année": return { from: startOfYear(end), to: new Date(end.getFullYear(), 11, 31) };
    default: return null;
  }
}

/**
 * Dates COURTES pour le bouton de période sur mobile :
 *   un jour            « 29 oct. »
 *   même mois          « 26 – 29 oct. »
 *   mois différents    « 30 sept. – 29 oct. »
 *   autre année        « 1 – 20 oct. 2025 » (l'année n'apparaît que si ce n'est pas l'année en cours)
 *   plusieurs années   « 30/12/25 – 05/01/26 »
 */
function getPeriodShortDates(now = new Date()) {
  const range = getPeriodRange(now);
  if (!range) return "";
  const { from, to } = range;
  const short = (d) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const numeric = (d) => d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "2-digit" });
  if (from.getFullYear() !== to.getFullYear()) return `${numeric(from)} – ${numeric(to)}`;
  const year = from.getFullYear() !== now.getFullYear() ? ` ${from.getFullYear()}` : "";
  if (from.getTime() === to.getTime()) return `${short(from)}${year}`;
  if (from.getMonth() === to.getMonth()) return `${from.getDate()} – ${short(to)}${year}`;
  return `${short(from)} – ${short(to)}${year}`;
}

/** Contenu du bouton de période sur mobile : nom de la période + dates courtes. */
function updatePeriodButton() {
  const name = document.getElementById("period-name");
  const dates = document.getElementById("period-dates");
  if (!name || !dates) return;
  const custom = !!(PeriodState.customFrom && PeriodState.customTo);
  name.textContent = custom ? "Personnalisé" : PeriodState.label;
  dates.textContent = getPeriodShortDates();
}

function updatePeriodDisplays() {
  const text = getPeriodDisplayLabel();
  document.querySelectorAll(".period-context span").forEach((el) => { el.textContent = text; });
  updatePeriodButton();
}

function initPeriodDisplays() {
  document.querySelectorAll(".modal .modal-header").forEach((header) => {
    const title = header.querySelector(".modal-title");
    if (!title || header.querySelector(".period-context")) return;
    const display = document.createElement("span");
    display.className = "period-context period-context--modal";
    display.innerHTML = '<i class="bi bi-calendar3"></i><span></span>';
    title.insertAdjacentElement("afterend", display);
  });
  updatePeriodDisplays();
}
