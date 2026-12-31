/**
 * Notifications discrètes (classes préfixées « app-toast » : Bootstrap a déjà une classe .toast masquée par défaut) (remplacent les alert() bloquants).
 *   notify("Message", "success" | "info" | "warning" | "error", { duration, action, details })
 *   action = { label: "Réessayer", onClick: () => … }
 *   details = texte technique (pour le support), replié sous « Détails »
 */
function notify(message, type = "info", options = {}) {
  let region = document.getElementById("toast-region");
  if (!region) {
    region = document.createElement("div");
    region.id = "toast-region";
    region.className = "app-toast-region";
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "Notifications");
    document.body.appendChild(region);
  }

  // Même message déjà affiché : on ne l'empile pas.
  for (const t of region.children) {
    if (t.dataset.message === message) return () => {};
  }
  while (region.children.length >= 4) region.firstElementChild.remove();

  const icons = {
    success: "bi-check-circle-fill",
    error: "bi-exclamation-octagon-fill",
    warning: "bi-exclamation-triangle-fill",
    info: "bi-info-circle-fill"
  };
  const el = document.createElement("div");
  el.className = `app-toast app-toast--${type}`;
  el.dataset.message = message;
  el.setAttribute("role", type === "error" ? "alert" : "status");

  const icon = document.createElement("i");
  icon.className = `bi ${icons[type] || icons.info}`;
  icon.setAttribute("aria-hidden", "true");
  const body = document.createElement("div");
  body.className = "app-toast__body";
  body.textContent = message;
  if (options.details) {
    const det = document.createElement("details");
    det.className = "app-error-details";
    const sum = document.createElement("summary");
    sum.textContent = "Détails";
    const pre = document.createElement("pre");
    pre.textContent = options.details;
    det.append(sum, pre);
    // Détail ouvert : la notification reste affichée le temps de le lire.
    det.addEventListener("toggle", () => {
      if (det.open) clearTimeout(timer);
    });
    body.append(det);
  }
  el.append(icon, body);

  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    el.remove();
  };

  if (options.action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "app-toast__action";
    btn.textContent = options.action.label;
    btn.addEventListener("click", () => {
      dismiss();
      options.action.onClick();
    });
    el.appendChild(btn);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "app-toast__close";
  close.setAttribute("aria-label", "Fermer la notification");
  close.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
  close.addEventListener("click", dismiss);
  el.appendChild(close);

  region.appendChild(el);
  timer = setTimeout(dismiss, options.duration ?? (type === "error" ? 8000 : 5000));
  return dismiss;
}
