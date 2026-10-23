/**
 * JTrucks Monitor — Authentification (écran de connexion)
 *
 * CORRECTIF session — toute la logique de login/session vit désormais
 * dans assets/js/api/session.js (doLogin, fetchWithCookies, promesse de
 * login partagée, gestion 401/403). Ce fichier ne fait plus que
 * l'exposer sous les noms attendus par login.html, en s'appuyant sur le
 * login UNIQUE de session.js (plus de Basic Auth par requête, plus de
 * mot de passe stocké côté client).
 */

/**
 * Vérifie les identifiants en interrogeant réellement FormSolution via le
 * login unique de session.js. En cas de succès, la session (cookie côté
 * FormSolution + indicateur sessionStorage côté UI) est déjà active.
 * @returns {Promise<boolean>}
 */
async function verifyCredentials(username, password) {
  try {
    await doLogin(username, password);
    return true;
  } catch (e) {
    console.warn("Auth FormSolution refusée :", e.message);
    return false;
  }
}

function logout() {
  clearAuthenticated();
  window.location.href = "/login";
}
