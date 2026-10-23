/* Formulaire de contact : envoi via /api/contact (avant : action="#", rien n'était envoyé). */
(function () {
  const form = document.querySelector(".contact-form");
  const status = document.getElementById("contact-status");
  if (!form || !status) return;

  const MESSAGES = {
    ok: "Merci ! Votre message a bien été envoyé, nous vous répondrons rapidement.",
    invalid: "Veuillez vérifier les champs obligatoires et votre adresse email.",
    rate_limited: "Trop de messages envoyés. Merci de réessayer plus tard.",
    default: "L'envoi a échoué. Merci de réessayer dans un instant.",
  };

  function show(text, isError) {
    status.textContent = text;
    status.className = "contact-status " + (isError ? "contact-status--error" : "contact-status--ok");
    status.hidden = false;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    status.hidden = true;

    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      const resp = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        form.reset();
        show(MESSAGES.ok, false);
      } else {
        let code = "default";
        try { code = (await resp.json()).error; } catch (_) {}
        show(MESSAGES[code] || MESSAGES.default, true);
      }
    } catch (_) {
      show(MESSAGES.default, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
})();
