/**
 * État de la vue (onglet + période) dans l'URL, et préférences locales.
 *
 *   #tab=statistiques&p=Hier                    onglet + période
 *   #tab=facturation&p=Personnalisé&du=2026-10-01&au=2026-10-20
 *
 * - Valeurs par défaut (Tableau de bord, Aujourd'hui) : pas de hash.
 * - Bouton « précédent » : un changement d'onglet ajoute une entrée d'historique.
 * - Période mémorisée dans localStorage si l'URL n'en précise pas ; menu replié aussi.
 */
const ViewState = (() => {
  const KEY_PERIOD = "jtm:period";
  const KEY_SIDEBAR = "jtm:sidebar";
  const DEFAULT_TAB = "dashboard";
  const DEFAULT_PERIOD = "Aujourd'hui";
  const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

  let initialTab = DEFAULT_TAB;
  let period = { label: DEFAULT_PERIOD, from: null, to: null };

  const store = {
    get(k) {
      try { return localStorage.getItem(k); } catch (_) { return null; }
    },
    set(k, v) {
      try { localStorage.setItem(k, v); } catch (_) { /* stockage indisponible */ }
    }
  };

  function validPeriod(p) {
    if (!p) return null;
    if (p.from && p.to) {
      return ISO_DAY.test(p.from) && ISO_DAY.test(p.to)
        ? { label: `${p.from} → ${p.to}`, from: p.from, to: p.to }
        : null;
    }
    return p.label && p.label !== "Personnalisé" && PERIOD_OPTIONS.includes(p.label)
      ? { label: p.label, from: null, to: null }
      : null;
  }

  function parseHash(hash) {
    const q = new URLSearchParams((hash || "").replace(/^#/, ""));
    const tab = q.get("tab");
    const hasPeriod = q.has("p") || q.has("du");
    return {
      tab: tab && TAB_LABELS[tab] ? tab : null,
      period: hasPeriod ? validPeriod({ label: q.get("p"), from: q.get("du"), to: q.get("au") }) : null
    };
  }

  function buildHash() {
    const q = new URLSearchParams();
    if (currentTab !== DEFAULT_TAB) q.set("tab", currentTab);
    if (PeriodState.customFrom && PeriodState.customTo) {
      q.set("p", "Personnalisé");
      q.set("du", PeriodState.customFrom);
      q.set("au", PeriodState.customTo);
    } else if (currentPeriod !== DEFAULT_PERIOD) {
      q.set("p", currentPeriod);
    }
    const s = q.toString();
    return s ? "#" + s : "";
  }

  /** À appeler AVANT initNavigation() : le sélecteur de période lit currentPeriod. */
  function restore() {
    const fromUrl = parseHash(location.hash);
    initialTab = fromUrl.tab || DEFAULT_TAB;

    let stored = null;
    try { stored = JSON.parse(store.get(KEY_PERIOD) || "null"); } catch (_) { /* ignoré */ }
    period = fromUrl.period || validPeriod(stored) || period;
    currentPeriod = period.label;

    if (window.innerWidth >= 992 && store.get(KEY_SIDEBAR) === "collapsed") {
      document.getElementById("sidebar")?.classList.add("collapsed");
      document.querySelector(".app-shell")?.classList.add("sidebar-collapsed");
    }
  }

  /** Applique la période restaurée (remplace l'ancien setPeriodFromLabel(currentPeriod)). */
  function applyRestoredPeriod() {
    setPeriodFromLabel(period.label, period.from, period.to);
    document.querySelectorAll(".period-pill").forEach((el) => { el.textContent = period.label; });
    if (typeof updatePeriodDisplays === "function") updatePeriodDisplays();
  }

  function sync(mode) {
    store.set(KEY_PERIOD, JSON.stringify({
      label: currentPeriod,
      from: PeriodState.customFrom,
      to: PeriodState.customTo
    }));
    const hash = buildHash();
    if (location.hash === hash) return;
    const url = location.pathname + location.search + hash;
    if (mode === "push") history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }

  /** Précédent / suivant du navigateur. */
  function onPopState() {
    const s = parseHash(location.hash);
    const tab = s.tab || DEFAULT_TAB;
    if (tab !== currentTab) switchTab(tab, { silent: true });
    const p = s.period || { label: DEFAULT_PERIOD, from: null, to: null };
    if (p.label !== currentPeriod) applyPeriod(p.label, p.from, p.to);
  }

  function saveSidebar(collapsed) {
    store.set(KEY_SIDEBAR, collapsed ? "collapsed" : "expanded");
  }

  return { restore, applyRestoredPeriod, sync, onPopState, saveSidebar, initialTab: () => initialTab };
})();
