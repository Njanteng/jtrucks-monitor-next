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

      let ok = false;
      try {
        ok = await verifyCredentials(username, password);
      } catch (err) {
        console.error("Échec de la vérification des identifiants :", err);
      }

      if (ok) {
        // CORRECTIF session : doLogin() (appelé par verifyCredentials, voir
        // assets/js/api/session.js) a déjà marqué la session comme active
        // et posé le cookie via le proxy — rien de plus à faire ici.
        errorEl.hidden = true;
        window.location.href = "/";
        return;
      }

      errorEl.textContent = "Identifiant ou mot de passe incorrect.";
      errorEl.hidden = false;
      document.getElementById("password").value = "";
      if (submitBtn) submitBtn.disabled = false;
    });
