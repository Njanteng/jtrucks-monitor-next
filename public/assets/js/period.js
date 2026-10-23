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
  label: "Aujourd'hui",
  customFrom: null,
  customTo: null
};

/**
 * CORRECTIF v10 : toujours envoyer un filtre serveur (jamais {}).
 * Même en mode "Aujourd'hui", lastUpdate = 'd-0,*'.
 */
function getDateFilter() {
  return { lastUpdate: `d-${PeriodState.currentDays},*` };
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

  const now = new Date();

  switch (label) {
    case "Aujourd'hui":
      PeriodState.isTodayMode = true;
      PeriodState.dayOffset = 0;
      PeriodState.currentDays = 0;
      break;
    case "Hier":
      // d-1,* (hier + aujourd'hui), puis filtre client sur hier seul.
      PeriodState.dayOffset = 1;
      PeriodState.currentDays = 1;
      break;
    case "7 derniers jours":
      PeriodState.currentDays = 7;
      break;
    case "30 derniers jours":
      PeriodState.currentDays = 30;
      break;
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
      // Personnalisé "YYYY-MM-DD → YYYY-MM-DD" ou libellé libre
      if (customFrom && customTo) {
        const from = new Date(customFrom);
        const to = new Date(customTo);
        if (!isNaN(from) && !isNaN(to)) {
          const span = Math.max(0, Math.ceil((to - from) / (1000 * 60 * 60 * 24)));
          PeriodState.currentDays = Math.max(span, daysSince(from));
        } else {
          PeriodState.currentDays = 7;
        }
      } else {
        PeriodState.currentDays = 7;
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
    case "Ce trimestre": return range(startOfQuarter(end), new Date(end.getFullYear(), end.getMonth() + 3, 0));
    case "Ce semestre": return range(startOfSemester(end), new Date(end.getFullYear(), startOfSemester(end).getMonth() + 6, 0));
    case "Cette année": return range(startOfYear(end), new Date(end.getFullYear(), 11, 31));
    default: return PeriodState.label;
  }
}

function updatePeriodDisplays() {
  const text = getPeriodDisplayLabel();
  document.querySelectorAll(".period-context span").forEach((el) => { el.textContent = text; });
}

function initPeriodDisplays() {
  document.querySelectorAll(".page-header").forEach((header) => {
    if (header.querySelector(".period-context")) return;
    const display = document.createElement("div");
    display.className = "period-context";
    display.innerHTML = '<i class="bi bi-calendar3"></i><span></span>';
    header.insertBefore(display, header.lastElementChild);
  });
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
