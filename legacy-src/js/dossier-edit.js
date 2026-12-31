/**
 * JTrucks Monitor — Modifier un dossier FormSolution (datastore) depuis le
 * panneau de détail d'une ligne (columns.js → mountDossierEditButton).
 *
 * API : /api/dossiers (droit MANAGE_TASK_EDIT), /api/dossiers/:uuid (lecture,
 * modification). Le serveur applique la tâche FormSolution
 * set_value_parametrable champ par champ, modifie aussi la copie FS|… de
 * chaque champ, relit le dossier et inscrit tout dans
 * jtrucks_modifications_dossiers. Seuls les dossiers terminés et non archivés
 * se modifient ; aucun recalcul n'est fait.
 */

const DE_API = "/api/dossiers";
const DE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DE_NUMERIC = new Set(["Integer", "Long", "Double", "Float", "BigDecimal"]);

const DossierEdit = {
  allowed: null, // null : pas encore vérifié
  checking: null,
  modal: null,
  instance: null,
  uuid: "",
  title: "",
  data: null, // réponse GET /api/dossiers/:uuid
  byPath: new Map(),
  values: new Map(), // valeurs saisies par l'utilisateur (path → texte)
  q: "",
  showProtected: false,
  stage: "edit", // edit | recap | busy | done
  result: null, // { ok, message, resultats }
  loading: false,
  error: ""
};

/* ───────── Utilitaires ───────── */

function deEl(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "selected" || k === "disabled") el[k] = !!v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c === null || c === undefined || c === false) return;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  });
  return el;
}

const deNorm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function deHuman(seg) {
  const t = String(seg).replace(/\[(\d+)\]$/, " $1").replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(seg);
}

async function deApi(method, path = "", body) {
  const res = await fetch(DE_API + path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    /* corps vide */
  }
  if (res.status === 401) {
    if (typeof handleAuthExpired === "function") handleAuthExpired();
    throw new Error("Session expirée : reconnectez-vous.");
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || "Le service est momentanément indisponible. Réessayez dans un instant.");
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** Même règle que le serveur (lib/dossiers.ts normalizeValue) : "" si la valeur convient, sinon le message. */
function deCheckValue(classe, v) {
  const t = String(v).trim();
  if (classe === "Integer" || classe === "Long") return /^-?\d{1,18}$/.test(t) ? "" : "Nombre entier attendu.";
  if (DE_NUMERIC.has(classe)) return t && Number.isFinite(Number(t.replace(",", "."))) ? "" : "Nombre attendu.";
  if (classe === "Date") {
    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return m && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? "" : "Date attendue (AAAA-MM-JJ).";
  }
  if (classe === "Boolean") return /^(true|false)$/i.test(t) ? "" : "Oui ou Non.";
  if (String(v).length > 2000) return "Texte trop long (2000 caractères au plus).";
  return "";
}

function deSame(classe, a, b) {
  if (DE_NUMERIC.has(classe)) {
    const x = String(a).trim().replace(",", ".");
    const y = String(b).trim().replace(",", ".");
    return x !== "" && y !== "" ? Number(x) === Number(y) : x === y;
  }
  if (classe === "Boolean") return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  return String(a) === String(b);
}

/** Valeur affichée d'un champ : saisie, ou recopiée de sa source modifiée, ou valeur du dossier. */
function deShown(c) {
  if (DossierEdit.values.has(c.path)) return DossierEdit.values.get(c.path);
  const src = deSourceOf(c);
  return src ? DossierEdit.values.get(src.path) : c.valeur;
}

/** Champ modifié par l'utilisateur dont `c` est la copie (et que `c` suit), sinon null. */
function deSourceOf(c) {
  if (DossierEdit.values.has(c.path)) return null;
  for (const p of c.copies) {
    const src = DossierEdit.byPath.get(p);
    if (src && DossierEdit.values.has(p) && src.copies.includes(c.path)) return src;
  }
  return null;
}

function deChanges() {
  return DossierEdit.data
    ? DossierEdit.data.champs.filter((c) => DossierEdit.values.has(c.path) && !deSame(c.classe, c.valeur, DossierEdit.values.get(c.path)))
    : [];
}

function deDateTime(v) {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return String(v || "");
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

/* ───────── Droit et bouton du panneau de détail ───────── */

function deCheckRight() {
  if (DossierEdit.allowed !== null) return Promise.resolve(DossierEdit.allowed);
  if (!DossierEdit.checking) {
    DossierEdit.checking = deApi("GET")
      .then((r) => (DossierEdit.allowed = !!(r && r.canEdit)))
      .catch(() => false) // réessayé à la prochaine ouverture
      .finally(() => { DossierEdit.checking = null; });
  }
  return DossierEdit.checking;
}

/**
 * Bouton « Modifier le dossier » en tête du panneau de détail, pour une ligne
 * qui correspond à un dossier (uuid) et un utilisateur qui en a le droit.
 */
function mountDossierEditButton(drawerEl, row, title, hideDrawer) {
  const slot = drawerEl.querySelector(".row-drawer__actions");
  if (!slot) return;
  slot.replaceChildren();
  slot.hidden = true;
  const uuid = row && typeof row.uuid === "string" ? row.uuid : "";
  if (!DE_UUID.test(uuid)) return;
  deCheckRight().then((ok) => {
    if (!ok || slot.dataset.uuid !== uuid) return;
    slot.replaceChildren(
      deEl("button", {
        type: "button",
        class: "btn-refresh de-open",
        title: "Modifier les données de ce dossier",
        onclick: () => {
          // L'éditeur s'ouvre une fois le panneau fermé : deux pièges de focus Bootstrap ne cohabitent pas.
          if (!drawerEl.classList.contains("show")) return openDossierEditor(uuid, title);
          drawerEl.addEventListener("hidden.bs.offcanvas", () => openDossierEditor(uuid, title), { once: true });
          hideDrawer();
        }
      }, [deEl("i", { class: "bi bi-pencil-square", "aria-hidden": "true" }), " Modifier le dossier"])
    );
    slot.hidden = false;
  });
  slot.dataset.uuid = uuid;
}

/* ───────── Fenêtre d'édition ───────── */

function deEnsureModal() {
  if (DossierEdit.modal) return;
  const m = deEl("div", { class: "modal fade de-modal", id: "modal-dossier-edit", tabindex: "-1", "aria-labelledby": "de-title", "aria-hidden": "true" },
    deEl("div", { class: "modal-dialog modal-xl modal-dialog-scrollable modal-fullscreen-md-down" },
      deEl("div", { class: "modal-content" }, [
        deEl("div", { class: "modal-header" }, [
          deEl("h5", { class: "modal-title", id: "de-title", text: "Modifier le dossier" }),
          deEl("button", { type: "button", class: "btn-close", "data-bs-dismiss": "modal", "aria-label": "Fermer" })
        ]),
        deEl("div", { class: "modal-body", id: "de-body" }),
        deEl("div", { class: "modal-footer", id: "de-footer" })
      ])
    )
  );
  // Pas de fermeture accidentelle (clic à côté, Échap) pendant l'écriture ou avec des saisies.
  m.addEventListener("hide.bs.modal", (e) => {
    if (DossierEdit.stage === "busy") return e.preventDefault();
    if (DossierEdit.stage !== "done" && deChanges().length && !m.dataset.confirmClose) {
      e.preventDefault();
      m.dataset.confirmClose = "1";
      notify("Des modifications ne sont pas enregistrées : fermez à nouveau pour les abandonner.", "warning");
      setTimeout(() => delete m.dataset.confirmClose, 4000);
    }
  });
  m.addEventListener("hidden.bs.modal", () => {
    delete m.dataset.confirmClose;
    DossierEdit.data = null;
    DossierEdit.values.clear();
  });
  document.body.appendChild(m);
  DossierEdit.modal = m;
  DossierEdit.instance = window.bootstrap ? window.bootstrap.Modal.getOrCreateInstance(m, { backdrop: "static" }) : null;
}

function openDossierEditor(uuid, title) {
  deEnsureModal();
  if (!DossierEdit.instance) return;
  Object.assign(DossierEdit, { uuid, title: title || "", data: null, q: "", showProtected: false, stage: "edit", result: null, error: "" });
  DossierEdit.values.clear();
  DossierEdit.byPath = new Map();
  deRender();
  DossierEdit.instance.show();
  deLoad();
}

async function deLoad() {
  DossierEdit.loading = true;
  DossierEdit.error = "";
  deRender();
  try {
    const data = await deApi("GET", `/${DossierEdit.uuid}`);
    DossierEdit.data = data;
    DossierEdit.byPath = new Map(data.champs.map((c) => [c.path, c]));
    DossierEdit.values.clear();
  } catch (e) {
    DossierEdit.error = e.message;
    DossierEdit.errorDetail = (e.data && e.data.detail) || "";
  } finally {
    DossierEdit.loading = false;
    deRender();
  }
}

function deRender() {
  const m = DossierEdit.modal;
  if (!m) return;
  const d = DossierEdit.data && DossierEdit.data.dossier;
  m.querySelector("#de-title").textContent = d ? `Modifier le dossier ${d.name}` : `Modifier le dossier ${DossierEdit.title}`.trim();
  const body = m.querySelector("#de-body");
  const footer = m.querySelector("#de-footer");
  const close = deEl("button", { type: "button", class: "btn-refresh", "data-bs-dismiss": "modal", text: DossierEdit.stage === "done" ? "Fermer" : "Annuler" });

  if (DossierEdit.loading) {
    body.replaceChildren(deEl("div", { class: "de-wait" }, [deEl("span", { class: "spinner-border spinner-border-sm", "aria-hidden": "true" }), " Lecture du dossier…"]));
    footer.replaceChildren(close);
    return;
  }
  if (DossierEdit.error) {
    body.replaceChildren(deEl("div", { class: "alert alert-danger", role: "alert", text: DossierEdit.error }, DossierEdit.errorDetail ? deEl("details", { class: "app-error-details" }, [deEl("summary", { text: "Détails" }), deEl("pre", { text: DossierEdit.errorDetail })]) : null));
    footer.replaceChildren(close, deEl("button", { type: "button", class: "btn-refresh", onclick: deLoad, text: "Réessayer" }));
    return;
  }
  if (!DossierEdit.data) {
    body.replaceChildren();
    footer.replaceChildren(close);
    return;
  }
  if (DossierEdit.stage === "recap") return deRenderRecap(body, footer, close);
  if (DossierEdit.stage === "busy") {
    body.replaceChildren(deEl("div", { class: "de-wait" }, [deEl("span", { class: "spinner-border spinner-border-sm", "aria-hidden": "true" }), ` Modification en cours (${deChanges().length} champ(s) et leurs copies)…`]));
    footer.replaceChildren();
    return;
  }
  if (DossierEdit.stage === "done") return deRenderDone(body, footer, close);
  deRenderEdit(body, footer, close);
}

function deHeader() {
  const d = DossierEdit.data.dossier;
  const info = [
    ["Application", d.application],
    ["Étape", d.stepDescription || d.step],
    ["État", d.workflowStatus === "DONE" ? "Terminé" : d.workflowStatus || "—"],
    ["Archivé", d.status === "ARCHIVED" ? "Oui" : "Non"]
  ];
  return deEl("div", { class: "de-head" }, info.map(([k, v]) => deEl("div", { class: "de-head__item" }, [deEl("span", { class: "de-head__label", text: k }), deEl("span", { text: v || "—" })])));
}

/** Champs groupés par branche (A|B pour A|B|c), branche FS à la fin. */
function deGroups(champs) {
  const groups = new Map();
  champs.forEach((c) => {
    const segs = c.path.split("|");
    const key = segs.slice(0, -1).join("|") || "(racine)";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  });
  return [...groups.entries()].sort((a, b) => (a[0].startsWith("FS") ? 1 : 0) - (b[0].startsWith("FS") ? 1 : 0));
}

function deMatches(c) {
  const q = deNorm(DossierEdit.q).trim();
  if (!q) return true;
  const text = deNorm(`${c.path} ${c.path.split("|").map(deHuman).join(" ")} ${deShown(c)}`);
  return q.split(/\s+/).every((w) => text.includes(w));
}

function deRenderEdit(body, footer, close) {
  const { data } = DossierEdit;
  const locked = data.dossier.verrou;
  const champs = data.champs.filter((c) => (DossierEdit.showProtected || !c.protege) && deMatches(c));
  const nProtected = data.champs.filter((c) => c.protege).length;

  const search = deEl("input", {
    type: "search",
    class: "form-control",
    id: "de-q",
    placeholder: "Rechercher un champ ou une valeur…",
    value: DossierEdit.q,
    "aria-label": "Rechercher un champ",
    oninput: (e) => {
      DossierEdit.q = e.target.value;
      deRenderKeepFocus("de-q");
    }
  });
  const toolbar = deEl("div", { class: "de-toolbar" }, [
    deEl("div", { class: "list-search" }, search),
    deEl("label", { class: "fc-check" }, [
      deEl("input", { type: "checkbox", checked: DossierEdit.showProtected, onchange: (e) => { DossierEdit.showProtected = e.target.checked; deRender(); } }),
      ` Afficher les champs protégés (${nProtected})`
    ])
  ]);

  const groups = deGroups(champs).map(([key, list]) => {
    const title = key === "(racine)" ? "Racine" : key.split("|").map(deHuman).join(" › ");
    return deEl("details", { class: "de-group", open: true }, [
      deEl("summary", {}, [deEl("span", { text: title }), key.startsWith("FS") ? deEl("span", { class: "de-group__hint", text: " — copies lues par les vues du Monitor" }) : null, deEl("span", { class: "de-group__count", text: String(list.length) })]),
      deEl("div", { class: "de-fields" }, list.map((c) => deFieldRow(c, !!locked)))
    ]);
  });

  body.replaceChildren(...[
    deHeader(),
    locked ? deEl("div", { class: "alert alert-warning de-alert", role: "alert" }, [deEl("i", { class: "bi bi-lock-fill", "aria-hidden": "true" }), " ", locked]) : null,
    !locked ? deEl("p", { class: "de-note" }, "Chaque champ est modifié dans le dossier ; sa copie (lue par les tableaux) suit automatiquement. Aucun recalcul : corrigez aussi les champs calculés (écart, consommation, montants…).") : null,
    toolbar,
    groups.length ? deEl("div", { class: "de-groups" }, groups) : deEl("p", { class: "de-empty", text: "Aucun champ ne correspond à la recherche." }),
    deHistory()
  ].filter(Boolean));

  const n = deChanges().length;
  const invalid = deChanges().some((c) => deCheckValue(c.classe, DossierEdit.values.get(c.path)));
  footer.replaceChildren(
    deEl("span", { class: "de-count", id: "de-count", text: n ? `${n} champ(s) modifié(s)` : "Aucune modification" }),
    close,
    deEl("button", { type: "button", class: "btn-refresh", id: "de-reset", disabled: !n, onclick: () => { DossierEdit.values.clear(); deRender(); }, text: "Tout annuler" }),
    deEl("button", { type: "button", class: "btn-refresh de-primary", id: "de-review", disabled: !!locked || !n || invalid, onclick: () => { DossierEdit.stage = "recap"; deRender(); } }, [deEl("i", { class: "bi bi-eye", "aria-hidden": "true" }), " Vérifier les modifications"])
  );
}

function deRenderKeepFocus(id) {
  const el = document.getElementById(id);
  const pos = el && el.selectionStart;
  deRender();
  const again = document.getElementById(id);
  if (again) {
    again.focus();
    if (pos !== null && pos !== undefined && again.setSelectionRange) again.setSelectionRange(pos, pos);
  }
}

function deInput(c, disabled) {
  const v = deShown(c);
  const common = { "data-path": c.path, disabled, "aria-label": c.path };
  if (c.classe === "Boolean") {
    const cur = String(v).toLowerCase();
    return deEl("select", { class: "rj-input rj-input--select de-input", ...common }, [
      !/^(true|false)$/.test(cur) ? deEl("option", { value: v, selected: true, text: v || "(vide)" }) : null,
      deEl("option", { value: "true", selected: cur === "true", text: "Oui" }),
      deEl("option", { value: "false", selected: cur === "false", text: "Non" })
    ]);
  }
  if (c.classe === "Date") return deEl("input", { type: "date", class: "rj-input de-input", value: v, ...common });
  if (DE_NUMERIC.has(c.classe)) return deEl("input", { type: "text", inputmode: c.classe === "Integer" || c.classe === "Long" ? "numeric" : "decimal", class: "rj-input de-input de-input--num", value: v, ...common });
  if (String(v).length > 70 || String(v).includes("\n")) return deEl("textarea", { class: "rj-input de-input de-input--memo", rows: Math.min(5, Math.max(2, Math.ceil(String(v).length / 70))), ...common }, v);
  return deEl("input", { type: "text", class: "rj-input rj-input--text de-input", value: v, ...common });
}

function deFieldRow(c, locked) {
  const leaf = c.path.split("|").pop();
  const src = deSourceOf(c);
  const changed = DossierEdit.values.has(c.path) && !deSame(c.classe, c.valeur, DossierEdit.values.get(c.path));
  const err = changed ? deCheckValue(c.classe, DossierEdit.values.get(c.path)) : "";
  const input = deInput(c, locked || !!c.protege || !!src);
  if (!c.protege && !locked && !src) {
    const onChange = (e) => {
      const val = e.target.value;
      if (deSame(c.classe, c.valeur, val)) DossierEdit.values.delete(c.path);
      else DossierEdit.values.set(c.path, val);
      deRefreshRow(c);
    };
    input.addEventListener("input", onChange);
    input.addEventListener("change", onChange);
  }
  const notes = [
    c.protege ? deEl("span", { class: "de-tag de-tag--lock", title: c.protege }, [deEl("i", { class: "bi bi-lock", "aria-hidden": "true" }), ` ${c.protege}`]) : null,
    src ? deEl("span", { class: "de-tag de-tag--copy", text: `Suit ${src.path}` }) : null,
    !src && c.copies.length ? deEl("span", { class: "de-tag", title: c.copies.join("\n"), text: `Copie : ${c.copies.join(", ")}` }) : null,
    changed ? deEl("span", { class: "de-tag de-tag--old", text: `Avant : ${c.valeur === "" ? "(vide)" : c.valeur}` }) : null,
    err ? deEl("span", { class: "de-tag de-tag--err", role: "alert", text: err }) : null
  ];
  return deEl("div", { class: `de-field${changed ? " de-field--changed" : ""}${src ? " de-field--copy" : ""}${c.protege ? " de-field--locked" : ""}${err ? " de-field--invalid" : ""}`, "data-field": c.path }, [
    deEl("div", { class: "de-field__label" }, [deEl("span", { class: "de-field__name", text: deHuman(leaf) }), deEl("span", { class: "de-field__type", text: c.classe })]),
    deEl("div", { class: "de-field__path", text: c.path }),
    input,
    deEl("div", { class: "de-field__notes" }, notes.filter(Boolean))
  ]);
}

/** Met à jour la ligne saisie, ses copies et le pied de fenêtre, sans tout redessiner (le focus reste). */
function deRefreshRow(c) {
  const box = DossierEdit.modal.querySelector("#de-body");
  const repl = (champ, keepInput) => {
    const old = box.querySelector(`.de-field[data-field="${CSS.escape(champ.path)}"]`);
    if (!old) return;
    const fresh = deFieldRow(champ, !!DossierEdit.data.dossier.verrou);
    if (keepInput) {
      // Le champ saisi garde son élément (focus, curseur) : seules les notes et classes changent.
      old.className = fresh.className;
      old.querySelector(".de-field__notes").replaceWith(fresh.querySelector(".de-field__notes"));
    } else old.replaceWith(fresh);
  };
  repl(c, true);
  c.copies.forEach((p) => {
    const copy = DossierEdit.byPath.get(p);
    if (copy) repl(copy, false);
  });
  const n = deChanges().length;
  const invalid = deChanges().some((x) => deCheckValue(x.classe, DossierEdit.values.get(x.path)));
  const count = DossierEdit.modal.querySelector("#de-count");
  if (count) count.textContent = n ? `${n} champ(s) modifié(s)` : "Aucune modification";
  const review = DossierEdit.modal.querySelector("#de-review");
  if (review) review.disabled = !!DossierEdit.data.dossier.verrou || !n || invalid;
  const reset = DossierEdit.modal.querySelector("#de-reset");
  if (reset) reset.disabled = !n;
}

/** Champs numériques voisins (même branche) non modifiés : rien n'est recalculé, on les signale. */
function deNeighbours(changes) {
  const changed = new Set(changes.map((c) => c.path));
  changes.forEach((c) => c.copies.forEach((p) => changed.add(p)));
  const out = new Map();
  changes.filter((c) => DE_NUMERIC.has(c.classe)).forEach((c) => {
    const parent = c.path.split("|").slice(0, -1).join("|");
    DossierEdit.data.champs
      .filter((o) => !o.protege && DE_NUMERIC.has(o.classe) && !changed.has(o.path) && o.path.split("|").slice(0, -1).join("|") === parent && !o.path.startsWith("FS|"))
      .forEach((o) => out.set(o.path, o));
  });
  return [...out.values()];
}

function deRenderRecap(body, footer, close) {
  const changes = deChanges();
  const rows = [];
  changes.forEach((c) => {
    const v = DossierEdit.values.get(c.path);
    rows.push(deEl("tr", {}, [deEl("td", { class: "de-path", text: c.path }), deEl("td", { text: c.valeur === "" ? "(vide)" : c.valeur }), deEl("td", { class: "de-new", text: v === "" ? "(vide)" : v }), deEl("td", { text: c.classe })]));
    c.copies.filter((p) => !DossierEdit.values.has(p)).forEach((p) => {
      const cp = DossierEdit.byPath.get(p);
      rows.push(deEl("tr", { class: "de-row--copy" }, [deEl("td", { class: "de-path", text: `↳ ${p}` }), deEl("td", { text: cp ? cp.valeur : "" }), deEl("td", { class: "de-new", text: v }), deEl("td", { text: cp ? `${cp.classe} (copie)` : "copie" })]));
    });
  });
  const neighbours = deNeighbours(changes);
  body.replaceChildren(...[
    deHeader(),
    deEl("p", { class: "de-note", text: "Vérifiez avant d'enregistrer. Chaque ligne est écrite dans le dossier et inscrite à l'historique des modifications. Si une écriture échoue, les champs déjà modifiés reprennent leur ancienne valeur." }),
    deEl("div", { class: "data-table-wrap" }, deEl("table", { class: "data-table de-recap" }, [
      deEl("thead", {}, deEl("tr", {}, ["Champ", "Ancienne valeur", "Nouvelle valeur", "Type"].map((h) => deEl("th", { text: h })))),
      deEl("tbody", {}, rows)
    ])),
    neighbours.length ? deEl("div", { class: "alert alert-warning de-alert", role: "status" }, [
      deEl("strong", { text: "À vérifier : " }),
      "aucun recalcul n'est fait. Champs numériques voisins non modifiés : ",
      neighbours.map((o) => `${deHuman(o.path.split("|").pop())} (${o.valeur})`).join(", "),
      "."
    ]) : null
  ].filter(Boolean));
  footer.replaceChildren(
    close,
    deEl("button", { type: "button", class: "btn-refresh", onclick: () => { DossierEdit.stage = "edit"; deRender(); }, text: "Retour" }),
    deEl("button", { type: "button", class: "btn-refresh de-primary", id: "de-confirm", onclick: deSubmit }, [deEl("i", { class: "bi bi-check2-circle", "aria-hidden": "true" }), " Enregistrer"])
  );
}

async function deSubmit() {
  const changes = deChanges().map((c) => ({ path: c.path, valeur: DossierEdit.values.get(c.path), attendu: c.valeur }));
  if (!changes.length) return;
  DossierEdit.stage = "busy";
  deRender();
  try {
    const r = await deApi("POST", `/${DossierEdit.uuid}`, { changes });
    DossierEdit.result = { ok: true, resultats: r.resultats, journal: r.journal, journalErreur: r.journalErreur, message: "" };
    notify(`Dossier ${r.dossier.name} modifié (${r.resultats.length} champ(s)).`, "success");
    deRefreshData();
  } catch (e) {
    const d = e.data || {};
    DossierEdit.result = { ok: false, status: e.status, code: d.error, message: e.message, detail: d.detail || "", resultats: d.resultats || [], restored: d.restored };
    if (d.error === "apply_failed") deRefreshData();
  }
  DossierEdit.stage = "done";
  deRender();
}

/** Les vues ne voient pas la modification par le delta lastUpdate (inchangé) : tout est relu. */
function deRefreshData() {
  if (typeof invalidateViewCaches === "function") invalidateViewCaches();
  if (typeof refreshAll === "function") refreshAll({ force: true }).catch(() => {});
}

const DE_RESULT_LABELS = { OK: "Enregistré", ECHEC: "Échec", ANNULEE: "Annulé (remis)", NON_FAITE: "Non fait", RESTAURATION_ECHEC: "Échec de la remise" };

function deRenderDone(body, footer, close) {
  const r = DossierEdit.result;
  const table = r.resultats.length ? deEl("div", { class: "data-table-wrap" }, deEl("table", { class: "data-table de-recap" }, [
    deEl("thead", {}, deEl("tr", {}, ["Champ", "Ancienne valeur", "Nouvelle valeur", "Résultat"].map((h) => deEl("th", { text: h })))),
    deEl("tbody", {}, r.resultats.map((x) => deEl("tr", { class: `de-res--${x.resultat.toLowerCase()}` }, [
      deEl("td", { class: "de-path", text: x.copieDe ? `↳ ${x.path}` : x.path }),
      deEl("td", { text: x.ancienne === "" ? "(vide)" : x.ancienne }),
      deEl("td", { text: x.nouvelle === "" ? "(vide)" : x.nouvelle }),
      deEl("td", { title: x.message || "", text: DE_RESULT_LABELS[x.resultat] || x.resultat })
    ])))
  ])) : null;
  const conflict = r.code === "conflict" || r.code === "locked";
  body.replaceChildren(...[
    deHeader(),
    r.ok
      ? deEl("div", { class: "alert alert-success de-alert", role: "status" }, [deEl("i", { class: "bi bi-check-circle-fill", "aria-hidden": "true" }), " Modification enregistrée et vérifiée. Les tableaux du Monitor sont rechargés."])
      : deEl("div", { class: `alert ${r.restored === false ? "alert-danger" : "alert-warning"} de-alert`, role: "alert", text: r.message }, r.detail ? deEl("details", { class: "app-error-details" }, [deEl("summary", { text: "Détails" }), deEl("pre", { text: r.detail })]) : null),
    r.ok && !r.journal ? deEl("div", { class: "alert alert-warning de-alert", role: "alert", text: "La modification est faite, mais elle n'a pas pu être inscrite à l'historique des modifications." }, r.journalErreur ? deEl("details", { class: "app-error-details" }, [deEl("summary", { text: "Détails" }), deEl("pre", { text: r.journalErreur })]) : null) : null,
    table
  ].filter(Boolean));
  footer.replaceChildren(
    close,
    deEl("button", {
      type: "button",
      class: "btn-refresh de-primary",
      onclick: () => { DossierEdit.stage = "edit"; DossierEdit.result = null; deLoad(); }
    }, [deEl("i", { class: "bi bi-arrow-clockwise", "aria-hidden": "true" }), conflict || !r.ok ? " Recharger le dossier" : " Modifier encore"])
  );
}

function deHistory() {
  const { journal, journalErreur } = DossierEdit.data;
  if (journalErreur) return deEl("div", { class: "de-empty" }, [deEl("p", { text: "Historique indisponible pour le moment." }), deEl("details", { class: "app-error-details" }, [deEl("summary", { text: "Détails" }), deEl("pre", { text: journalErreur })])]);
  if (!journal.length) return deEl("p", { class: "de-empty", text: "Aucune modification faite depuis le Monitor sur ce dossier." });
  return deEl("details", { class: "de-group de-history" }, [
    deEl("summary", {}, [deEl("span", { text: "Historique des modifications faites depuis le Monitor" }), deEl("span", { class: "de-group__count", text: String(journal.length) })]),
    deEl("div", { class: "data-table-wrap data-table-wrap--scroll" }, deEl("table", { class: "data-table de-recap" }, [
      deEl("thead", {}, deEl("tr", {}, ["Date", "Auteur", "Champ", "Ancienne", "Nouvelle", "Résultat"].map((h) => deEl("th", { text: h })))),
      deEl("tbody", {}, journal.map((j) => deEl("tr", {}, [
        deEl("td", { text: deDateTime(j.date) }),
        deEl("td", { text: j.auteur }),
        deEl("td", { class: "de-path", title: j.message || "", text: j.champ }),
        deEl("td", { text: j.ancienne }),
        deEl("td", { text: j.nouvelle }),
        deEl("td", { text: DE_RESULT_LABELS[j.resultat] || j.resultat })
      ])))
    ]))
  ]);
}
