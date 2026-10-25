/**
 * JTrucks Monitor — Point d'entrée
 * Initialise l'UI puis charge les données FormSolution.
 */

document.addEventListener("DOMContentLoaded", async () => {
  ViewState.restore(); // onglet / période / menu replié depuis l'URL ou le stockage local
  initNavigation();
  initDashboard();
  initStats();
  initReports();
  initApps();
  initExploitation();
  initModals();
  initFleetMap();
  initLoadingUI();

  switchTab(ViewState.initialTab(), { silent: true });
  ViewState.applyRestoredPeriod();
  ViewState.sync("replace");
  window.addEventListener("popstate", ViewState.onPopState);

  document.addEventListener("jtrucks:data-ready", () => {
    const footer = document.querySelector(".app-footer span:last-child");
    if (footer && Store.lastRefresh) {
      footer.textContent =
        "Mise à jour : " +
        Store.lastRefresh.toLocaleTimeString("fr-FR");
    }
  });

  document.addEventListener("jtrucks:data-error", (e) => {
    console.error(e.detail);
  });

  try {
    await refreshAll();
    console.info(
      "%cJTrucks Monitor",
      "color:#155EEF;font-weight:bold",
      "— données FormSolution chargées"
    );
  } catch (err) {
    // Déjà signalé à l'utilisateur par LoadingUI (statut + notification « Réessayer »).
    console.error(err);
  }
});

/**
 * Retrieves stored user info.
 * @returns {Object|null}
 */
function getUserInfo() {
    const user = localStorage.getItem("userInfo");
    return user ? JSON.parse(user) : null;
}

/**
 * Get initials from a full name string
 * @param {string} fullName - The user's full name
 * @returns {string} - The initials in uppercase
 */
function getInitials(fullName) {
    if (typeof fullName !== 'string') {
        throw new Error("Invalid input: fullName must be a string.");
    }

    // Trim and split by spaces, filter out empty parts
    const parts = fullName.trim().split(/\s+/).filter(Boolean);

    if (parts.length === 0) {
        return ""; // No valid name
    }

    // If only one name, return its first letter
    if (parts.length === 1) {
        return parts[0].charAt(0).toUpperCase();
    }

    // Take first letter of first and last name
    const firstInitial = parts[0].charAt(0).toUpperCase();
    const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();

    return firstInitial + lastInitial;
}

const user = getUserInfo();
if (user) {
    document.getElementById('sidebar-fullname-initials').innerHTML = getInitials(user.fullName);
    document.getElementById('sidebar-fullname').innerHTML = user.fullName;
    document.getElementById('sidebar-username').innerHTML = user.name;

    // Point 4 — Menu utilisateur topbar : même logique que la Sidebar.
    document.getElementById('topbar-fullname-initials').innerHTML = getInitials(user.fullName);
    document.getElementById('topbar-fullname').innerHTML = user.fullName;
    document.getElementById('topbar-username').innerHTML = user.name;

    document.getElementById('menu-fullname-initials').innerHTML = getInitials(user.fullName);
    document.getElementById('menu-fullname').innerHTML = user.fullName;
    document.getElementById('menu-username').innerHTML = user.name;
}