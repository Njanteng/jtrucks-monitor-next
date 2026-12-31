/**
 * JTrucks Monitor — Session FormSolution (login unique + cookies)
 *
 * SEUL point d'entrée pour l'authentification FormSolution dans tout le
 * dashboard. Avant ce module, chaque appel de vue (assets/js/api/
 * formsolution.js) renvoyait le header `Authorization: Basic ...` en
 * plus du cookie : FormSolution recréait alors une session à CHAQUE
 * requête (une centaine de sessions ouvertes pour une seule visite du
 * dashboard).
 *
 * Principe retenu :
 *   1. UN SEUL appel Basic Auth (doLogin) pose un cookie de session côté
 *      FormSolution, via le proxy (voir server/proxy.js) qui réécrit le
 *      Set-Cookie pour qu'il soit accepté par le navigateur.
 *   2. Toutes les requêtes suivantes (fetchWithCookies) repartent avec
 *      `credentials: "include"` SEULEMENT — plus jamais de header
 *      Authorization après le login.
 *   3. Si plusieurs vues/widgets déclenchent un login en même temps, ils
 *      partagent la MÊME promesse (_loginPromise) au lieu d'en déclencher
 *      chacun un nouveau — évite une course qui recréerait plusieurs
 *      sessions.
 *   4. Un 401/403 en cours de session signifie que le cookie n'est plus
 *      valide côté FormSolution : on redirige proprement vers l'écran de
 *      connexion (une seule fois, même si plusieurs requêtes parallèles
 *      échouent en même temps) plutôt que de retenter un login silencieux.
 */

// Pas de slash final : chaque appelant compose son propre chemin
// (`${FORMSOLUTION_API_BASE}/rest/...`). Toujours un chemin relatif :
// ne JAMAIS coder "localhost" ici, y compris en développement (le
// serveur server/proxy.js sert le front ET l'API sur la même origine,
// donc un chemin relatif fonctionne indifféremment en local et en prod).
const FORMSOLUTION_API_BASE = "/api";

// Simple indicateur "session ouverte" côté UI (utilisé par les gardes de
// redirection dans login.html / index.html). Ne contient plus, depuis ce
// correctif, l'identifiant/mot de passe : la session réelle vit dans le
// cookie HttpOnly posé par FormSolution, invisible et inutile à
// manipuler depuis le JS.
const AUTH_SESSION_KEY = "jtm-auth";

const FETCH_TIMEOUT_MS = 30000; // délai max d'une requête de vue

let _loginPromise = null; // promesse de login partagée, cf. point 3 ci-dessus
let _authExpiredHandled = false; // anti double-redirection sur 401/403 en rafale

function isAuthenticated() {
  return !!sessionStorage.getItem(AUTH_SESSION_KEY);
}

function markAuthenticated() {
  sessionStorage.setItem(AUTH_SESSION_KEY, "1");
  _authExpiredHandled = false;
}

/** Onglet (et période) à rouvrir après une reconnexion due à l'expiration de la session. */
const RETOUR_APRES_CONNEXION_KEY = "jtm_retour_apres_connexion";

/** Adresse du tableau de bord après la connexion : celle d'avant l'expiration, si récente. */
function urlApresConnexion() {
  let r = null;
  try {
    r = JSON.parse(sessionStorage.getItem(RETOUR_APRES_CONNEXION_KEY) || "null");
    sessionStorage.removeItem(RETOUR_APRES_CONNEXION_KEY);
  } catch (_) {
    r = null;
  }
  const ok = r && typeof r.hash === "string" && /^#[\w%=&.+-]*$/.test(r.hash) && Date.now() - r.at < 12 * 3600 * 1000;
  return ok ? "/" + r.hash : "/";
}

function clearAuthenticated() {
  sessionStorage.removeItem(AUTH_SESSION_KEY);
  _loginPromise = null;
}

/**
 * UN SEUL login Basic Auth pour toute la session dashboard.
 * @returns {Promise<object>} la réponse JSON de /rest/auth/me
 */
function doLogin(username, password) {
  if (_loginPromise) return _loginPromise;

  _loginPromise = (async () => {
    // Le Basic Auth vers FormSolution est construit CÔTÉ SERVEUR (/api/login) :
    // le navigateur n'envoie plus qu'un JSON, jamais un en-tête Authorization.
    let resp;
    try {
      resp = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "include"
      });
    } catch (e) {
      const err = new Error("Service indisponible (réseau)");
      err.code = "network";
      throw err;
    }

    if (!resp.ok) {
      const err = new Error(`Login échoué : HTTP ${resp.status}`);
      err.status = resp.status;
      err.code =
        resp.status === 401 ? "invalid_credentials" : resp.status === 429 ? "rate_limited" : "unavailable";
      if (resp.status === 429) err.retryAfter = Number(resp.headers.get("Retry-After")) || 0;
      throw err;
    }

    const data = await resp.json();
    if (!data || !data.account) {
      const err = new Error("Identifiants refusés par FormSolution");
      err.code = "invalid_credentials";
      throw err;
    }

    localStorage.setItem("userInfo", JSON.stringify(data.account));
    markAuthenticated();
    return data;
  })();

  // Un login raté ne doit pas bloquer les tentatives suivantes (ex: mauvais
  // mot de passe puis nouvel essai) : on libère la promesse partagée.
  _loginPromise.catch(() => {
    _loginPromise = null;
  });

  return _loginPromise;
}

/**
 * Requête vers une vue/endpoint FormSolution en réutilisant le cookie de
 * session posé par doLogin() — jamais de nouveau Basic Auth ici.
 */
async function fetchWithCookies(url, options = {}) {
  if (!isAuthenticated()) {
    throw new Error("Pas de session active — appelez doLogin() avant fetchWithCookies().");
  }

  // Délai maximal : une API qui ne répond pas ne doit pas figer l'interface.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  if (options.signal) options.signal.addEventListener("abort", () => controller.abort());

  let resp;
  try {
    resp = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.headers || {})
        // ⭐ PAS de Authorization ni de Cookie manuel ici : le navigateur les
        // gère lui-même grâce à credentials:"include".
      },
      credentials: "include"
    });
  } catch (e) {
    throw new Error(
      e && e.name === "AbortError"
        ? "Le serveur FormSolution met trop de temps à répondre. Réessayez dans un instant."
        : "Connexion au serveur impossible. Vérifiez votre réseau."
    );
  } finally {
    clearTimeout(timer);
  }

  if (resp.status === 401 || resp.status === 403) {
    handleAuthExpired();
    throw new Error(`HTTP ${resp.status} (session expirée)`);
  }

  return resp;
}

/** Déconnecte proprement l'utilisateur et le renvoie à l'écran de connexion. */
function handleAuthExpired() {
  if (_authExpiredHandled) return;
  _authExpiredHandled = true;
  // Travail en cours (facture non enregistrée, champ actif) et onglet : rétablis après la reconnexion.
  try {
    document.dispatchEvent(new CustomEvent("jtrucks:auth-expired"));
  } catch (e) {
    console.warn("Sauvegarde avant reconnexion impossible :", e);
  }
  try {
    sessionStorage.setItem(RETOUR_APRES_CONNEXION_KEY, JSON.stringify({ hash: location.hash || "", at: Date.now() }));
  } catch (_) {
    /* stockage indisponible : retour au tableau de bord */
  }
  clearAuthenticated();
  window.location.href = "/login?expired=1";
}
