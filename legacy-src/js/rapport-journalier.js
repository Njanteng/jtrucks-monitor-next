/**
 * ══════════════════════════════════════════════════════════════════
 * Rapport journalier de consommation de carburant (onglet Carburation,
 * panneau #panel-rapport-journalier) — reprend le formulaire papier.
 * ══════════════════════════════════════════════════════════════════
 * État lu par /api/carburation/rapport-journalier dans les tables
 * FormSolution jtrucks_reservoirs_carburant (réservoirs « Interne ») et
 * jtrucks_voies_consommation_carburant (voies « POMPE ») :
 *   (2) Stock d'ouverture      = stock_fermeture
 *   (3) Qté ordonnée consommée = qte_ordonnee_consommee
 *   (4) Qté consommée (vanne)  = vanne
 *   index A/C (début)          = compteur_precedent, B/D (fin) = compteur_courant
 * Saisi : (7) réception (une seule par jour : un fournisseur, des litres par
 *         réservoir), (8) jauge en cm, (9) litres.
 * Calculé :
 *   (1)  Stock théorique  = (2) + (7) − (3) − (4)
 *   (5)  Conso index      = (B) − (A) + (D) − (C)   (total seulement :
 *                           aucune pompe n'est liée à une cuve)
 *   (6)  Écart pompiste   = (3) − (5)              (total seulement)
 *   (10) Stock fermeture  = (9)
 *   (11) Écart théorique  = (10) + (3) + (4) − (2) − (7)
 * « Clôturer la journée » écrit la clôture côté serveur, avec la session
 * FormSolution de l'utilisateur (droit STUDIO_DATASOURCE_EDIT requis, sinon
 * FormSolution refuse), puis télécharge le PDF du rapport tel qu'il était
 * affiché (lib/rapport-journalier.ts).
 */

const RJ_API = "/api/carburation/rapport-journalier";

const RapportJournalierState = {
  etat: null, // { reservoirs: [...], pompes: [...] } tel que lu par le serveur
  user: null,
  derniereCloture: null,
  source: "",
  loading: null,
  error: "",
  closing: false,
  confirming: false,
  date: "",
  jauges: {}, // id → texte saisi
  litres: {}, // id → texte saisi
  reception: { fournisseur: "", quantites: {} }, // une seule par jour ; quantites : id → texte saisi
  observations: ""
};

/* ───────── Utilitaires ───────── */

function rjToday() {
  return rapportDateKey(new Date());
}

/** Texte saisi → nombre (virgule acceptée), ou null si vide / invalide. */
function rjParse(text) {
  const s = String(text ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function rjFmt(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return formatNumber(n, digits);
}

/** Décimales affichées : jauges en cm et écarts avec une décimale, comme l'ancien rapport. */
const RJ_DIGITS = { jauge: 1, ecartTheo: 1, ecartPompiste: 1 };

function rjFmtKey(key, n) {
  return rjFmt(n, RJ_DIGITS[key] || 0);
}

/** Libellés de colonne du PDF, comme l'ancien rapport : « Cuve 20M3 », « Autres ». */
function rjPdfReservoirLabel(id) {
  const m = String(id).toUpperCase().match(/^CUVE\s*(\d+)\s*M3$/);
  if (m) return `Cuve ${m[1]}M3`;
  if (/^FUTS?$/i.test(id)) return "Autres";
  return String(id);
}

function rjReservoirLabel(id) {
  const m = String(id).toUpperCase().match(/^CUVE\s*(\d+)\s*M3$/);
  if (m) return `Cuve ${m[1]} m³`;
  if (/^FUTS?$/i.test(id)) return "Autres (fûts)";
  return String(id);
}

function rjPompeLabel(id, i) {
  const m = String(id).match(/(\d+)$/);
  return `Pompe ${m ? m[1] : i + 1}`;
}

/** Les cuves ont une jauge ; les fûts (« Autres ») non. */
function rjHasJauge(id) {
  return /^CUVE/i.test(String(id));
}

function rjEl(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c === null || c === undefined) return;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  });
  return el;
}

/* ───────── Calcul ───────── */

/**
 * Rapport complet à partir de l'état des tables et des saisies.
 * @returns {{ date, colonnes, total, pompes, consoIndex, ecartPompiste, reception, erreurs, alertes }}
 */
function computeRapportJournalier(etat = RapportJournalierState.etat, s = RapportJournalierState) {
  const erreurs = [];
  const alertes = [];
  const reservoirs = (etat && etat.reservoirs) || [];
  const pompesEtat = (etat && etat.pompes) || [];

  const rec = s.reception || { fournisseur: "", quantites: {} };
  const fournisseur = String(rec.fournisseur || "").trim();

  const colonnes = reservoirs.map((res) => {
    const label = rjReservoirLabel(res.id);
    const recText = String(rec.quantites[res.id] ?? "").trim();
    const recParsed = rjParse(recText);
    if (recText && (recParsed === null || !Number.isInteger(recParsed) || recParsed < 0)) {
      erreurs.push(`${label} : la réception (7) doit être un nombre entier de litres.`);
    }
    const reception = recParsed !== null && Number.isInteger(recParsed) && recParsed > 0 ? recParsed : 0;
    const ouverture = res.stock_fermeture;
    const ordonnee = res.qte_ordonnee_consommee ?? 0;
    const vanne = res.vanne ?? 0;
    const jauge = rjHasJauge(res.id) ? rjParse(s.jauges[res.id]) : null;
    const quantite = rjParse(s.litres[res.id]);
    const theorique = ouverture === null ? null : ouverture + reception - ordonnee - vanne;
    const fermeture = quantite;
    const ecartTheo = fermeture === null || ouverture === null ? null : fermeture + ordonnee + vanne - ouverture - reception;

    if (quantite === null) erreurs.push(`${label} : saisissez la quantité relevée (9) en litres.`);
    else if (!Number.isInteger(quantite) || quantite < 0) erreurs.push(`${label} : la quantité (9) doit être un nombre entier de litres.`);
    if (ouverture === null) alertes.push(`${label} : aucun stock de fermeture précédent dans la table (stock d'ouverture inconnu).`);
    if (res.capacite && quantite !== null && quantite > res.capacite) {
      alertes.push(`${label} : la quantité relevée (${rjFmt(quantite)} L) dépasse la capacité (${rjFmt(res.capacite)} L).`);
    }
    if (res.capacite && res.qte_courante !== null && res.qte_courante > res.capacite) {
      alertes.push(`${label} : la quantité courante de la table (${rjFmt(res.qte_courante)} L) dépasse la capacité (${rjFmt(res.capacite)} L).`);
    }
    if (rjHasJauge(res.id) && jauge === null && quantite !== null) alertes.push(`${label} : jauge (8) non renseignée.`);

    return {
      id: res.id,
      label,
      hasJauge: rjHasJauge(res.id),
      capacite: res.capacite,
      theorique,
      ouverture,
      ordonnee,
      vanne,
      reception,
      jauge,
      quantite,
      fermeture,
      ecartTheo
    };
  });

  const sum = (key) => {
    const values = colonnes.map((c) => c[key]);
    if (!values.length || values.some((v) => v === null || v === undefined)) return null;
    return values.reduce((a, b) => a + b, 0);
  };

  const pompes = pompesEtat.map((p, i) => {
    const debut = p.compteur_precedent;
    const fin = p.compteur_courant;
    const conso = debut === null || fin === null ? null : fin - debut;
    if (conso !== null && conso < 0) alertes.push(`${rjPompeLabel(p.id, i)} : index de fin inférieur à l'index de début.`);
    if (conso === null) alertes.push(`${rjPompeLabel(p.id, i)} : index manquant dans la table.`);
    return { id: p.id, label: rjPompeLabel(p.id, i), debut, fin, conso };
  });
  const consoIndex = pompes.length && pompes.every((p) => p.conso !== null) ? pompes.reduce((a, p) => a + p.conso, 0) : null;
  const ordonneeTotal = sum("ordonnee");
  const total = {
    theorique: sum("theorique"),
    ouverture: sum("ouverture"),
    ordonnee: ordonneeTotal,
    vanne: sum("vanne"),
    reception: sum("reception"),
    jauge: colonnes.some((c) => c.jauge !== null) ? colonnes.reduce((a, c) => a + (c.jauge || 0), 0) : null,
    quantite: sum("quantite"),
    fermeture: sum("fermeture"),
    ecartTheo: sum("ecartTheo")
  };

  const recue = colonnes.some((c) => c.reception > 0);
  if (recue && !fournisseur) alertes.push("Réception (7) : fournisseur non renseigné.");
  if (!recue && fournisseur) alertes.push("Réception (7) : fournisseur saisi sans quantité reçue.");

  if (!s.date) erreurs.push("Choisissez la date du rapport.");
  const last = RapportJournalierState.derniereCloture;
  if (last && s.date && s.date <= last.date) {
    alertes.push(`La journée du ${rapportFrDate(last.date)} a déjà été clôturée${last.by ? ` par ${last.by}` : ""}.`);
  }
  if (!reservoirs.length) erreurs.push("Aucun réservoir interne n'est enregistré : contactez l'administrateur.");

  return {
    date: s.date,
    colonnes,
    total,
    pompes,
    consoIndex,
    ecartPompiste: ordonneeTotal === null || consoIndex === null ? null : ordonneeTotal - consoIndex,
    reception: { recue, date: recue ? s.date : "", fournisseur },
    observations: s.observations,
    erreurs,
    alertes
  };
}

/* ───────── Chargement ───────── */

async function rjApi(method, body) {
  const res = await fetch(RJ_API, {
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
    handleAuthExpired();
    throw new Error("Session expirée : reconnectez-vous.");
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || "Le service est momentanément indisponible. Réessayez dans un instant.");
    err.status = res.status;
    err.detail = (data && data.detail) || "";
    throw err;
  }
  return data;
}

function loadRapportJournalier(force = false) {
  const s = RapportJournalierState;
  if (s.loading) return s.loading;
  if (s.etat && !force) return Promise.resolve();
  s.error = "";
  s.errorDetail = "";
  renderRapportJournalier();
  s.loading = rjApi("GET")
    .then((data) => {
      s.etat = data.etat;
      s.user = data.user;
      s.derniereCloture = data.derniereCloture;
      s.source = data.source || "";
    })
    .catch((e) => {
      s.error = e.message || "Chargement impossible.";
      s.errorDetail = e.detail || "";
    })
    .finally(() => {
      s.loading = null;
      renderRapportJournalier();
    });
  renderRapportJournalier();
  return s.loading;
}

/* ───────── Affichage ───────── */

function rjNumInput(value, onInput, attrs = {}) {
  return rjEl("input", {
    type: "text",
    inputmode: "decimal",
    class: "rj-input",
    value: value ?? "",
    oninput: (e) => onInput(e.target.value),
    ...attrs
  });
}

/** Ne redessine que les cellules calculées (garde le focus des champs). */
function rjRefreshComputed() {
  const r = computeRapportJournalier();
  document.querySelectorAll("[data-rj]").forEach((cell) => {
    const [key, col] = cell.dataset.rj.split(":");
    const src = col === "total" ? r.total : r.colonnes.find((c) => c.id === col);
    if (!src) return;
    cell.textContent = rjFmtKey(key, src[key]);
    cell.classList.toggle("rj-neg", typeof src[key] === "number" && src[key] < 0);
  });
  const ep = document.getElementById("rj-ecart-pompiste");
  if (ep) ep.textContent = rjFmtKey("ecartPompiste", r.ecartPompiste);
  rjRenderMessages(r);
}

function rjRenderMessages(r) {
  const box = document.getElementById("rj-messages");
  if (!box) return;
  box.replaceChildren();
  if (r.erreurs.length) {
    box.append(rjEl("div", { class: "rj-msg rj-msg--error" }, [rjEl("strong", { text: "À compléter avant la clôture :" }), rjEl("ul", {}, r.erreurs.map((m) => rjEl("li", { text: m })))]));
  }
  if (r.alertes.length) {
    box.append(rjEl("div", { class: "rj-msg rj-msg--warning" }, [rjEl("strong", { text: "À vérifier :" }), rjEl("ul", {}, r.alertes.map((m) => rjEl("li", { text: m })))]));
  }
  const closeBtn = document.getElementById("btn-rj-cloturer");
  if (closeBtn) {
    const s = RapportJournalierState;
    closeBtn.disabled = !s.etat || s.closing || r.erreurs.length > 0;
  }
}

function rjRenderGrid(r) {
  const s = RapportJournalierState;
  const cols = r.colonnes;
  const head = rjEl("tr", {}, [rjEl("th", { text: "" }), ...cols.map((c) => rjEl("th", { class: "cell-num", text: c.label })), rjEl("th", { class: "cell-num", text: "Total" })]);

  const computedRow = (label, key, { totalOnly = false } = {}) =>
    rjEl("tr", {}, [
      rjEl("th", { scope: "row", text: label }),
      ...cols.map((c) => (totalOnly ? rjEl("td", { class: "cell-num rj-na", text: "" }) : rjEl("td", { class: `cell-num${c[key] < 0 ? " rj-neg" : ""}`, "data-rj": `${key}:${c.id}`, text: rjFmtKey(key, c[key]) }))),
      rjEl("td", { class: `cell-num rj-total${r.total[key] < 0 ? " rj-neg" : ""}`, "data-rj": `${key}:total`, text: rjFmtKey(key, r.total[key]) })
    ]);
  const rec = s.reception;
  const fournisseurRow = rjEl("tr", {}, [
    rjEl("th", { scope: "row", text: "Réception (7) — fournisseur" }),
    rjEl("td", { colspan: cols.length }, rjEl("input", {
      type: "text",
      class: "rj-input rj-input--text",
      value: rec.fournisseur,
      maxlength: 120,
      placeholder: "Fournisseur (une réception par jour)",
      "aria-label": "Fournisseur de la réception du jour",
      oninput: (e) => {
        rec.fournisseur = e.target.value;
        rjRefreshComputed();
      }
    })),
    rjEl("td", { class: "rj-na", text: "" })
  ]);
  const receptionRow = rjEl("tr", {}, [
    rjEl("th", { scope: "row", text: "Réception (7) — quantité (L)" }),
    ...cols.map((c) =>
      rjEl("td", { class: "cell-num" }, rjNumInput(rec.quantites[c.id], (v) => {
        rec.quantites[c.id] = v;
        rjRefreshComputed();
      }, { inputmode: "numeric", placeholder: "0", "aria-label": `Litres reçus — ${c.label}` }))
    ),
    rjEl("td", { class: "cell-num rj-total", "data-rj": "reception:total", text: rjFmt(r.total.reception) })
  ]);

  const pompeRows = r.pompes.map((p, i) =>
    rjEl("tr", {}, [
      rjEl("th", { scope: "row", class: "rj-sub", text: `Conso index (5) — ${p.label} ${i === 0 ? "(B)−(A)" : i === 1 ? "(D)−(C)" : ""}` }),
      ...cols.map(() => rjEl("td", { class: "rj-na", text: "" })),
      rjEl("td", { class: "cell-num rj-total", text: rjFmt(p.conso) })
    ])
  );

  const jaugeRow = rjEl("tr", {}, [
    rjEl("th", { scope: "row", text: "Jauge (cm) (8)" }),
    ...cols.map((c) =>
      rjEl(
        "td",
        { class: "cell-num" },
        c.hasJauge
          ? rjNumInput(s.jauges[c.id], (v) => {
              s.jauges[c.id] = v;
              rjRefreshComputed();
            }, { "aria-label": `Jauge en cm — ${c.label}` })
          : rjEl("span", { class: "rj-na-text", text: "—" })
      )
    ),
    rjEl("td", { class: "cell-num rj-total", "data-rj": "jauge:total", text: rjFmtKey("jauge", r.total.jauge) })
  ]);
  const litresRow = rjEl("tr", {}, [
    rjEl("th", { scope: "row", text: "Quantité (L) (9)" }),
    ...cols.map((c) =>
      rjEl(
        "td",
        { class: "cell-num" },
        rjNumInput(s.litres[c.id], (v) => {
          s.litres[c.id] = v;
          rjRefreshComputed();
        }, { inputmode: "numeric", "aria-label": `Quantité relevée en litres — ${c.label}` })
      )
    ),
    rjEl("td", { class: "cell-num rj-total", "data-rj": "quantite:total", text: rjFmt(r.total.quantite) })
  ]);

  const body = rjEl("tbody", {}, [
    computedRow("Stock théorique (1)", "theorique"),
    computedRow("Stock d'ouverture (2)", "ouverture"),
    computedRow("Qté ordonnée consommée (3)", "ordonnee"),
    computedRow("Qté consommée (vanne) (4)", "vanne"),
    ...pompeRows,
    rjEl("tr", {}, [
      rjEl("th", { scope: "row", text: "Écart pompiste (6) = (3) − (5)" }),
      ...cols.map(() => rjEl("td", { class: "rj-na", text: "" })),
      rjEl("td", { class: "cell-num rj-total", id: "rj-ecart-pompiste", text: rjFmtKey("ecartPompiste", r.ecartPompiste) })
    ]),
    fournisseurRow,
    receptionRow,
    jaugeRow,
    litresRow,
    computedRow("Stock de fermeture (10)", "fermeture"),
    computedRow("Écart théorique (11) = (10) + (3) + (4) − (2) − (7)", "ecartTheo")
  ]);
  return rjEl("div", { class: "data-table-wrap" }, rjEl("table", { class: "data-table rj-grid" }, [rjEl("thead", {}, head), body]));
}

function rjRenderPompes(r) {
  const rows = r.pompes.map((p, i) => {
    const a = String.fromCharCode(65 + i * 2);
    const b = String.fromCharCode(66 + i * 2);
    return rjEl("tr", {}, [
      rjEl("th", { scope: "row", text: p.label }),
      rjEl("td", { class: "cell-num", text: `${rjFmt(p.debut)} (${a})` }),
      rjEl("td", { class: "cell-num", text: `${rjFmt(p.fin)} (${b})` }),
      rjEl("td", { class: "cell-num rj-total", text: rjFmt(p.conso) })
    ]);
  });
  return rjEl("div", { class: "data-table-wrap" }, rjEl("table", { class: "data-table rj-pompes" }, [
    rjEl("thead", {}, rjEl("tr", {}, [rjEl("th", { text: "Pompe" }), rjEl("th", { class: "cell-num", text: "Index début" }), rjEl("th", { class: "cell-num", text: "Index fin" }), rjEl("th", { class: "cell-num", text: "Litres au compteur" })])),
    rjEl("tbody", {}, rows.length ? rows : rjEl("tr", {}, rjEl("td", { colspan: 4, text: "Aucune pompe enregistrée." })))
  ]));
}

function rjRenderConfirm(r) {
  const s = RapportJournalierState;
  if (!s.confirming) return null;
  return rjEl("div", { class: "rj-confirm", role: "alertdialog", "aria-labelledby": "rj-confirm-title" }, [
    rjEl("div", { id: "rj-confirm-title", class: "rj-confirm__title", text: `Clôturer la journée du ${rapportFrDate(r.date)} ?` }),
    rjEl("p", { text: "Les stocks de fermeture saisis seront enregistrés, les quantités consommées et vanne remises à 0, et l'index de début de chaque pompe remplacé par son index de fin. Cette action ne peut pas être annulée depuis le Monitor. Le PDF du rapport sera téléchargé." }),
    rjEl("div", { class: "rj-confirm__actions" }, [
      rjEl("button", { type: "button", class: "btn-refresh rj-btn-danger", id: "btn-rj-confirmer", disabled: s.closing, onclick: rjConfirmCloture }, [rjEl("i", { class: s.closing ? "bi bi-arrow-repeat rj-spin" : "bi bi-lock-fill", "aria-hidden": "true" }), s.closing ? " Clôture en cours…" : " Confirmer la clôture"]),
      rjEl("button", { type: "button", class: "btn-refresh", disabled: s.closing, onclick: () => { s.confirming = false; renderRapportJournalier(); } }, "Annuler")
    ])
  ]);
}

function renderRapportJournalier() {
  const box = document.getElementById("rj-body");
  if (!box) return;
  const s = RapportJournalierState;
  if (!s.date) s.date = rjToday();

  const info = document.getElementById("rj-info");
  if (info) {
    const parts = [];
    if (s.derniereCloture) {
      const at = new Date(s.derniereCloture.closedAt);
      parts.push(`Dernière clôture : journée du ${rapportFrDate(s.derniereCloture.date)}, le ${at.toLocaleDateString("fr-FR")} à ${at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}${s.derniereCloture.by ? ` par ${s.derniereCloture.by}` : ""}`);
    } else if (s.etat) {
      parts.push("Aucune clôture enregistrée par le Monitor");
    }
    info.textContent = parts.join(" · ");
  }

  if (s.loading && !s.etat) {
    box.replaceChildren(rjEl("div", { class: "block-state" }, [rjEl("i", { class: "bi bi-arrow-repeat rj-spin", "aria-hidden": "true" }), " Lecture des cuves et des pompes…"]));
    return;
  }
  if (s.error && !s.etat) {
    box.replaceChildren(rjEl("div", { class: "block-state" }, [
      rjEl("p", { text: s.error }),
      s.errorDetail ? rjEl("details", { class: "app-error-details" }, [rjEl("summary", { text: "Détails" }), rjEl("pre", { text: s.errorDetail })]) : null,
      rjEl("button", { type: "button", class: "btn-refresh", onclick: () => loadRapportJournalier(true) }, [rjEl("i", { class: "bi bi-arrow-clockwise", "aria-hidden": "true" }), " Réessayer"])
    ]));
    return;
  }
  if (!s.etat) {
    box.replaceChildren();
    return;
  }

  const r = computeRapportJournalier();
  box.replaceChildren(
    rjEl("div", { class: "rj-toolbar" }, [
      rjEl("label", { for: "rj-date", text: "Rapport du" }),
      rjEl("input", { type: "date", id: "rj-date", class: "rj-input rj-input--date", value: s.date, max: rjToday(), oninput: (e) => { s.date = e.target.value; rjRefreshComputed(); } }),
      s.error ? rjEl("span", { class: "rj-msg-inline", text: s.error }) : null
    ]),
    rjEl("div", { class: "rj-section" }, [rjEl("div", { class: "rj-section__title", text: "Index des pompes" }), rjRenderPompes(r)]),
    rjEl("div", { class: "rj-section" }, [rjEl("div", { class: "rj-section__title", text: "Consommation et stocks" }), rjEl("div", { id: "rj-grid-box" }, rjRenderGrid(r))]),
    rjEl("div", { class: "rj-section" }, [
      rjEl("label", { class: "rj-section__title", for: "rj-observations", text: "Observations" }),
      rjEl("textarea", { id: "rj-observations", class: "rj-input rj-textarea", rows: 3, maxlength: 2000, oninput: (e) => { s.observations = e.target.value; } }, s.observations)
    ]),
    rjEl("div", { id: "rj-messages" }),
    rjRenderConfirm(r)
  );
  rjRenderMessages(r);
}

/* ───────── Clôture ───────── */

function rjStartCloture() {
  const s = RapportJournalierState;
  const r = computeRapportJournalier();
  if (r.erreurs.length) {
    notify("Le rapport est incomplet : voir les points à compléter.", "warning");
    return;
  }
  s.confirming = true;
  renderRapportJournalier();
  document.getElementById("btn-rj-confirmer")?.focus();
}

async function rjConfirmCloture() {
  const s = RapportJournalierState;
  if (s.closing) return;
  const rapport = computeRapportJournalier();
  if (rapport.erreurs.length) return;
  s.closing = true;
  renderRapportJournalier();
  try {
    const litres = {};
    const jauges = {};
    rapport.colonnes.forEach((c) => {
      litres[c.id] = c.quantite;
      jauges[c.id] = c.jauge;
    });
    await rjApi("POST", {
      date: rapport.date,
      litres,
      jauges,
      reception: rapport.reception.recue
        ? { fournisseur: rapport.reception.fournisseur, quantites: Object.fromEntries(rapport.colonnes.map((c) => [c.id, c.reception])) }
        : null,
      observations: rapport.observations,
      etat: s.etat
    });
    s.confirming = false;
    notify(`Journée du ${rapportFrDate(rapport.date)} clôturée.`, "success");
    // Le PDF reprend le rapport tel qu'il était affiché, avant la remise à zéro.
    await generateRapportJournalierPdf(rapport, { final: true });
    s.jauges = {};
    s.litres = {};
    s.reception = { fournisseur: "", quantites: {} };
    s.observations = "";
    s.date = rjToday();
  } catch (e) {
    notify(e.message || "La clôture a échoué.", "error", { duration: 12000, details: e.detail });
    if (e.status === 409) s.confirming = false;
  } finally {
    s.closing = false;
    await loadRapportJournalier(true);
  }
}

/* ───────── PDF (mise en page de l'ancien rapport de la démarche) ───────── */

/** Couleurs du papier à en-tête Groupe Magnong. */
const RJ_PDF = {
  navy: [40, 56, 144],
  navyDark: [28, 40, 110],
  yellow: [248, 192, 0],
  yellowTint: [255, 247, 220],
  totalTint: [234, 237, 248],
  zebra: [247, 248, 252],
  rule: [222, 226, 238],
  ink: [33, 37, 41],
  muted: [120, 126, 140],
  red: [190, 30, 45]
};

/**
 * A4 portrait sur le papier à en-tête, en sections empilées comme l'ancien
 * « Rapport journalier de carburation » : Pompes, Statistiques de la journée,
 * Réception de carburant, Quantités mesurées dans les cuves, Écarts,
 * Observations, puis lieu, date et signatures.
 */
async function generateRapportJournalierPdf(r = computeRapportJournalier(), { final = false } = {}) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  const C = RJ_PDF;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const margins = await applyPdfPageTemplate(doc, "portrait");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const usable = pageWidth - margins.left - margins.right;
  const left = margins.left;
  const right = pageWidth - margins.right;
  const t = (v) => cleanPdfCellText(v);
  const fmt = (v, digits = 0) => (v === null || v === undefined || Number.isNaN(v) ? "" : t(formatNumber(v, digits)));
  /** Cellule numérique : négatif en rouge. */
  const num = (v, digits = 0) => ({ content: fmt(v, digits), styles: typeof v === "number" && v < 0 ? { textColor: C.red } : {} });
  const dash = () => ({ content: "—", styles: { textColor: C.muted } });
  const cols = r.colonnes;
  const ensureSpace = (h) => {
    if (y + h > pageHeight - margins.bottom) {
      doc.addPage();
      y = margins.top;
    }
  };

  // Titre
  let y = margins.top - 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...C.navy);
  doc.text(t(`Rapport journalier de carburation du ${rapportFrDate(r.date)}`), pageWidth / 2, y, { align: "center" });
  doc.setFillColor(...C.yellow);
  doc.rect(pageWidth / 2 - 22, y + 8, 44, 2.2, "F");
  y += 14;
  if (!final) {
    const label = "APERÇU — JOURNÉE NON CLÔTURÉE";
    doc.setFontSize(7);
    const w = doc.getTextWidth(label) + 16;
    doc.setDrawColor(...C.red);
    doc.setLineWidth(0.7);
    doc.roundedRect(pageWidth / 2 - w / 2, y + 2, w, 12, 6, 6, "S");
    doc.setTextColor(...C.red);
    doc.text(label, pageWidth / 2, y + 10.3, { align: "center" });
    y += 16;
  }
  y += 2;

  const section = (title, need = 70) => {
    ensureSpace(need);
    y += 7;
    doc.setFillColor(...C.yellow);
    doc.rect(left, y, 3, 10, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.6);
    doc.setTextColor(...C.navy);
    doc.text(t(title.toUpperCase()), left + 8, y + 8, { charSpace: 0.5 });
    y += 14;
  };

  /**
   * Tableau de la charte : en-tête bleu marine, lignes zébrées, chiffres à
   * droite, colonne Total (totalCol) en gras sur fond bleuté.
   */
  const table = (head, body, { columnStyles, numericCols, totalCol = null }) => {
    doc.autoTable({
      startY: y,
      theme: "plain",
      head: [head],
      body,
      columnStyles,
      tableWidth: usable,
      margin: { left: margins.left, right: margins.right, top: margins.top, bottom: margins.bottom },
      styles: {
        font: "helvetica",
        fontSize: 8.2,
        textColor: C.ink,
        cellPadding: { top: 3.6, bottom: 3.6, left: 6, right: 6 },
        lineColor: C.rule,
        lineWidth: { bottom: 0.5 },
        valign: "middle",
        overflow: "linebreak"
      },
      headStyles: { fillColor: C.navy, textColor: 255, fontStyle: "bold", fontSize: 7.6, lineWidth: 0 },
      alternateRowStyles: { fillColor: C.zebra },
      didParseCell: (d) => {
        const i = d.column.index;
        if (numericCols.includes(i) && d.cell.colSpan === 1) d.cell.styles.halign = "right";
        if (totalCol !== null && i === totalCol) {
          if (d.section === "head") d.cell.styles.fillColor = C.navyDark;
          else {
            d.cell.styles.fontStyle = "bold";
            d.cell.styles.fillColor = C.totalTint;
          }
        }
      }
    });
    y = doc.lastAutoTable.finalY;
  };

  // Pompes : deux pompes côte à côte, comme l'ancien rapport.
  section("Pompes");
  const pompeOpts = {
    columnStyles: { 0: { cellWidth: usable * 0.32 }, 1: { cellWidth: usable * 0.18 }, 2: { cellWidth: usable * 0.32, cellPadding: { top: 3.6, bottom: 3.6, left: 18, right: 6 } }, 3: { cellWidth: usable * 0.18 } },
    numericCols: [1, 3]
  };
  if (!r.pompes.length) {
    table(["Données", "", "", ""], [[{ content: t("Aucune pompe enregistrée."), colSpan: 4 }]], pompeOpts);
  }
  for (let k = 0; k < r.pompes.length; k += 2) {
    const pair = r.pompes.slice(k, k + 2);
    const head = [];
    const rows = [[], [], []];
    pair.forEach((p, j) => {
      const i = k + j;
      const a = String.fromCharCode(65 + i * 2);
      const b = String.fromCharCode(66 + i * 2);
      head.push("Données", t(p.label));
      rows[0].push(t(`Index début (${a})`), num(p.debut));
      rows[1].push(t(`Index fin (${b})`), num(p.fin));
      rows[2].push(t(`Consommation index P${i + 1} (${b}-${a})`), num(p.conso));
    });
    while (head.length < 4) {
      head.push("");
      rows.forEach((row) => row.push(""));
    }
    if (k + 2 >= r.pompes.length) {
      const hl = { fillColor: C.yellowTint, fontStyle: "bold", textColor: C.navy };
      rows.push([
        { content: "Consommation index totale (5)", styles: hl },
        { content: fmt(r.consoIndex), styles: hl },
        { content: "", styles: hl },
        { content: "", styles: hl }
      ]);
    }
    table(head, rows, pompeOpts);
  }

  // Grilles par réservoir
  const labelWidth = usable * 0.4;
  const valueWidth = (usable - labelWidth) / (cols.length + 1);
  const gridStyles = { 0: { cellWidth: labelWidth } };
  for (let i = 1; i <= cols.length + 1; i++) gridStyles[i] = { cellWidth: valueWidth };
  const totalCol = cols.length + 1;
  const gridOpts = { columnStyles: gridStyles, numericCols: Array.from({ length: cols.length + 1 }, (_, i) => i + 1), totalCol };
  const gridHead = ["Données", ...cols.map((c) => t(rjPdfReservoirLabel(c.id))), "Total"];
  const row = (label, key, digits = 0) => [t(label), ...cols.map((c) => num(c[key], digits)), num(r.total[key], digits)];
  const spanRow = (label, content, styles = {}) => [t(label), { content: t(content), colSpan: cols.length, styles }, ""];

  section("Statistiques de la journée");
  table(gridHead, [
    row("Stock théorique (1)", "theorique"),
    row("Stock d'ouverture (2)", "ouverture"),
    row("Quantité ordonnée consommée (3)", "ordonnee"),
    row("Quantité consommée vanne (4)", "vanne")
  ], gridOpts);

  section("Réception de carburant");
  const recue = r.reception.recue;
  table(gridHead, [
    spanRow("Date", recue ? rapportFrDate(r.date) : "—", recue ? {} : { textColor: C.muted }),
    spanRow("Fournisseur", recue ? r.reception.fournisseur || "—" : "Aucune réception ce jour", recue ? {} : { textColor: C.muted, fontStyle: "italic" }),
    row("Quantité (7)", "reception")
  ], gridOpts);

  section("Quantités mesurées dans les cuves");
  table(gridHead, [
    [t("Jauge (cm) (8)"), ...cols.map((c) => (c.hasJauge ? num(c.jauge, 1) : dash())), num(r.total.jauge, 1)],
    row("Quantité (L) (9)", "quantite"),
    row("Stock de fermeture (10)", "fermeture")
  ], gridOpts);

  section("Écarts");
  table(gridHead, [
    [t("Écart pompiste (6) = (3) - (5)"), ...cols.map(() => ""), num(r.ecartPompiste, 1)],
    row("Écart théorique (11) = (10) + (3) + (4) - (2) - (7)", "ecartTheo", 1)
  ], gridOpts);

  // Observations : cadre arrondi.
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.6);
  const obsLines = doc.splitTextToSize(t(r.observations || ""), usable - 16);
  const obsHeight = Math.max(30, obsLines.length * 11 + 14);
  section("Observations", obsHeight + 30);
  doc.setDrawColor(...C.rule);
  doc.setLineWidth(0.8);
  doc.roundedRect(left, y, usable, obsHeight, 4, 4, "S");
  doc.setFont("helvetica", obsLines.length ? "normal" : "italic");
  doc.setTextColor(...(obsLines.length ? C.ink : C.muted));
  doc.text(obsLines.length ? obsLines : ["Aucune observation."], left + 8, y + 13);
  y += obsHeight;

  // Lieu, date et signatures.
  ensureSpace(86);
  y += 16;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8.8);
  doc.setTextColor(...C.ink);
  doc.text(t(`Fait à Douala, le ${rapportFrDate(r.date)}`), right, y, { align: "right" });
  y += 10;
  const gap = 24;
  const boxW = (usable - gap) / 2;
  [["Le pompiste", left], ["Le contrôleur", left + boxW + gap]].forEach(([label, x]) => {
    doc.setFillColor(...C.yellow);
    doc.rect(x, y, 3, 10, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(...C.navy);
    doc.text(t(label.toUpperCase()), x + 8, y + 8, { charSpace: 0.5 });
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.8);
    doc.roundedRect(x, y + 15, boxW, 46, 4, 4, "S");
  });

  const filename = `rapport-journalier-carburant_${r.date}${final ? "" : "_apercu"}.pdf`;
  doc.save(filename);
}

/* ───────── Initialisation ───────── */

function initRapportJournalier() {
  if (!document.getElementById("panel-rapport-journalier")) return;
  document.getElementById("btn-rj-refresh")?.addEventListener("click", () => loadRapportJournalier(true));
  document.getElementById("btn-rj-apercu")?.addEventListener("click", () => {
    if (!RapportJournalierState.etat) return;
    generateRapportJournalierPdf(computeRapportJournalier(), { final: false });
  });
  document.getElementById("btn-rj-cloturer")?.addEventListener("click", rjStartCloture);
  renderRapportJournalier();
}
