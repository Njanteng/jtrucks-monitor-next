/* Extrait de login.html (script inline) pour fonctionner sous Next.js */
// CORRECTIF session : redirection propre depuis formsolution.js
    // (handleAuthExpired) sur 401/403 — informe l'utilisateur plutôt que
    // de le laisser sur un écran de connexion vide sans explication.
    if (new URLSearchParams(window.location.search).get("expired") === "1") {
      const errorEl = document.getElementById("login-error");
      errorEl.textContent = "Votre session a expiré. Merci de vous reconnecter.";
      errorEl.hidden = false;
    }

    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = document.getElementById("username").value.trim();
      const password = document.getElementById("password").value;
      const errorEl = document.getElementById("login-error");
      const submitBtn = document.querySelector("#login-form .btn-login");

      if (submitBtn) submitBtn.disabled = true;

      let message = "Identifiant ou mot de passe incorrect.";
      try {
        await doLogin(username, password);
        // doLogin() a posé les cookies via /api/login et marqué la session
        // active : il ne reste qu'à entrer dans le dashboard.
        errorEl.hidden = true;
        // Session expirée : retour à l'onglet où l'on était (la facture en cours est rétablie là).
        window.location.href = typeof urlApresConnexion === "function" ? urlApresConnexion() : "/";
        return;
      } catch (err) {
        console.warn("Échec de connexion :", err.message);
        if (err.code === "rate_limited") {
          const min = Math.max(1, Math.ceil((err.retryAfter || 60) / 60));
          message = `Trop de tentatives. Réessayez dans ${min} minute${min > 1 ? "s" : ""}.`;
        } else if (err.code === "network" || err.code === "unavailable") {
          message = "Service momentanément indisponible. Réessayez dans un instant.";
        }
      }

      errorEl.textContent = message;
      errorEl.hidden = false;
      document.getElementById("password").value = "";
      if (submitBtn) submitBtn.disabled = false;
    });
