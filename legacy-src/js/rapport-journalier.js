/**
 * ══════════════════════════════════════════════════════════════════
 * Rapport journalier de consommation de carburant (onglet Carburation,
 * panneau #panel-rapport-journalier) — reprend le formulaire papier.
 * ══════════════════════════════════════════════════════════════════
 * État lu par /api/carburation/rapport-journalier dans les tables
 * FormSolution reservoirs_carburant (réservoirs « Interne ») et
 * voies_consommation_carburant (voies « POMPE ») :
 *   (2) Stock d'ouverture      = stock_fermeture
 *   (3) Qté ordonnée consommée = qte_ordonnee_consommee
 *   (4) Qté consommée (vanne)  = vanne
 *   index A/C (début)          = compteur_precedent, B/D (fin) = compteur_courant
 * Saisi : (7) réceptions (plusieurs par jour), (8) jauge en cm, (9) litres.
 * Calculé :
 *   (1)  Stock théorique  = (2) + (7) − (3) − (4)
 *   (5)  Conso index      = (B) − (A) + (D) − (C)   (total seulement :
 *                           aucune pompe n'est liée à une cuve)
 *   (6)  Écart pompiste   = (3) − (5)              (total seulement)
 *   (10) Stock fermeture  = (9)
 *   (11) Écart théorique  = (10) + (3) + (4) − (2) − (7)
 * « Clôturer la journée » écrit la clôture côté serveur puis télécharge le
 * PDF du rapport tel qu'il était affiché (lib/rapport-journalier.ts).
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
  receptions: [], // { date, fournisseur, reservoir, quantite (texte) }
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
 * @returns {{ date, colonnes, total, pompes, consoIndex, ecartPompiste, receptions, erreurs, alertes }}
 */
function computeRapportJournalier(etat = RapportJournalierState.etat, s = RapportJournalierState) {
  const erreurs = [];
  const alertes = [];
  const reservoirs = (etat && etat.reservoirs) || [];
  const pompesEtat = (etat && etat.pompes) || [];

  const receptions = s.receptions.map((r) => ({ ...r, litres: rjParse(r.quantite) }));
  receptions.forEach((r, i) => {
    if (r.litres === null || r.litres <= 0 || !Number.isInteger(r.litres)) erreurs.push(`Réception ${i + 1} : quantité en litres entiers attendue.`);
    if (!r.reservoir) erreurs.push(`Réception ${i + 1} : choisissez le réservoir.`);
    if (!r.date) erreurs.push(`Réception ${i + 1} : date manquante.`);
    if (!String(r.fournisseur || "").trim()) alertes.push(`Réception ${i + 1} : fournisseur non renseigné.`);
  });

  const colonnes = reservoirs.map((res) => {
    const recs = receptions.filter((r) => r.reservoir === res.id);
    const reception = recs.reduce((sum, r) => sum + (r.litres || 0), 0);
    const ouverture = res.stock_fermeture;
    const ordonnee = res.qte_ordonnee_consommee ?? 0;
    const vanne = res.vanne ?? 0;
    const jauge = rjHasJauge(res.id) ? rjParse(s.jauges[res.id]) : null;
    const quantite = rjParse(s.litres[res.id]);
    const theorique = ouverture === null ? null : ouverture + reception - ordonnee - vanne;
    const fermeture = quantite;
    const ecartTheo = fermeture === null || ouverture === null ? null : fermeture + ordonnee + vanne - ouverture - reception;
    const label = rjReservoirLabel(res.id);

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
      receptionDates: [...new Set(recs.map((r) => rapportFrDate(r.date)).filter(Boolean))].join(" / "),
      receptionFournisseurs: [...new Set(recs.map((r) => String(r.fournisseur || "").trim()).filter(Boolean))].join(" / "),
      reception: recs.length ? reception : null,
      receptionValue: reception,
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
    reception: receptions.length ? sum("receptionValue") : null,
    quantite: sum("quantite"),
    fermeture: sum("fermeture"),
    ecartTheo: sum("ecartTheo")
  };

  if (!s.date) erreurs.push("Choisissez la date du rapport.");
  const last = RapportJournalierState.derniereCloture;
  if (last && s.date && s.date <= last.date) {
    alertes.push(`La journée du ${rapportFrDate(last.date)} a déjà été clôturée${last.by ? ` par ${last.by}` : ""}.`);
  }
  if (!reservoirs.length) erreurs.push("Aucun réservoir interne trouvé dans la table reservoirs_carburant.");

  return {
    date: s.date,
    colonnes,
    total,
    pompes,
    consoIndex,
    ecartPompiste: ordonneeTotal === null || consoIndex === null ? null : ordonneeTotal - consoIndex,
    receptions,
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
    const err = new Error((data && data.message) || `Erreur ${res.status}.`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function loadRapportJournalier(force = false) {
  const s = RapportJournalierState;
  if (s.loading) return s.loading;
  if (s.etat && !force) return Promise.resolve();
  s.error = "";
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
    cell.textContent = rjFmt(src[key]);
    cell.classList.toggle("rj-neg", typeof src[key] === "number" && src[key] < 0);
  });
  const ep = document.getElementById("rj-ecart-pompiste");
  if (ep) ep.textContent = rjFmt(r.ecartPompiste);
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
    closeBtn.disabled = !s.etat || s.closing || r.erreurs.length > 0 || !(s.user && s.user.canClose);
    closeBtn.title = s.user && !s.user.canClose ? "Vous n'êtes pas autorisé à clôturer la journée." : "";
  }
}

function rjRenderGrid(r) {
  const s = RapportJournalierState;
  const cols = r.colonnes;
  const head = rjEl("tr", {}, [rjEl("th", { text: "" }), ...cols.map((c) => rjEl("th", { class: "cell-num", text: c.label })), rjEl("th", { class: "cell-num", text: "Total" })]);

  const computedRow = (label, key, { totalOnly = false } = {}) =>
    rjEl("tr", {}, [
      rjEl("th", { scope: "row", text: label }),
      ...cols.map((c) => (totalOnly ? rjEl("td", { class: "cell-num rj-na", text: "" }) : rjEl("td", { class: `cell-num${c[key] < 0 ? " rj-neg" : ""}`, "data-rj": `${key}:${c.id}`, text: rjFmt(c[key]) }))),
      rjEl("td", { class: `cell-num rj-total${r.total[key] < 0 ? " rj-neg" : ""}`, "data-rj": `${key}:total`, text: rjFmt(r.total[key]) })
    ]);
  const textRow = (label, key) =>
    rjEl("tr", {}, [rjEl("th", { scope: "row", text: label }), ...cols.map((c) => rjEl("td", { class: "rj-text", text: c[key] || "" })), rjEl("td", { class: "rj-na", text: "" })]);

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
    rjEl("td", { class: "rj-na", text: "" })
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
      rjEl("td", { class: "cell-num rj-total", id: "rj-ecart-pompiste", text: rjFmt(r.ecartPompiste) })
    ]),
    textRow("Réception (7) — date", "receptionDates"),
    textRow("Réception (7) — fournisseur", "receptionFournisseurs"),
    computedRow("Réception (7) — quantité", "reception"),
    jaugeRow,
    litresRow,
    computedRow("Stock de fermeture (10)", "fermeture"),
    computedRow("Écart théo (11) = (10)+(3)+(4)−(2)−(7)", "ecartTheo")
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
    rjEl("tbody", {}, rows.length ? rows : rjEl("tr", {}, rjEl("td", { colspan: 4, text: "Aucune pompe dans la table voies_consommation_carburant." })))
  ]));
}

function rjRenderReceptions() {
  const s = RapportJournalierState;
  const ids = ((s.etat && s.etat.reservoirs) || []).map((r) => r.id);
  const rows = s.receptions.map((rec, i) =>
    rjEl("tr", {}, [
      rjEl("td", {}, rjEl("input", { type: "date", class: "rj-input rj-input--date", value: rec.date, "aria-label": `Date de la réception ${i + 1}`, oninput: (e) => { rec.date = e.target.value; rjRefreshAll(); } })),
      rjEl("td", {}, rjEl("input", { type: "text", class: "rj-input rj-input--text", value: rec.fournisseur, maxlength: 120, placeholder: "Fournisseur", "aria-label": `Fournisseur de la réception ${i + 1}`, oninput: (e) => { rec.fournisseur = e.target.value; rjRefreshAll(); } })),
      rjEl("td", {}, rjEl("select", { class: "rj-input rj-input--select", "aria-label": `Réservoir de la réception ${i + 1}`, onchange: (e) => { rec.reservoir = e.target.value; rjRefreshAll(); } }, [
        rjEl("option", { value: "", text: "Réservoir…" }),
        ...ids.map((id) => rjEl("option", { value: id, selected: rec.reservoir === id, text: rjReservoirLabel(id) }))
      ])),
      rjEl("td", { class: "cell-num" }, rjNumInput(rec.quantite, (v) => { rec.quantite = v; rjRefreshAll(); }, { inputmode: "numeric", placeholder: "Litres", "aria-label": `Quantité de la réception ${i + 1}` })),
      rjEl("td", {}, rjEl("button", { type: "button", class: "btn-refresh rj-btn-icon", title: "Retirer cette réception", "aria-label": `Retirer la réception ${i + 1}`, onclick: () => { s.receptions.splice(i, 1); renderRapportJournalier(); } }, rjEl("i", { class: "bi bi-x-lg", "aria-hidden": "true" })))
    ])
  );
  return rjEl("div", { class: "rj-section" }, [
    rjEl("div", { class: "rj-section__head" }, [
      rjEl("div", { class: "rj-section__title", text: "Réceptions de carburant (7)" }),
      rjEl("button", { type: "button", class: "btn-refresh", onclick: () => { s.receptions.push({ date: s.date || rjToday(), fournisseur: "", reservoir: "", quantite: "" }); renderRapportJournalier(); } }, [rjEl("i", { class: "bi bi-plus-lg", "aria-hidden": "true" }), " Ajouter une réception"])
    ]),
    rows.length
      ? rjEl("div", { class: "data-table-wrap" }, rjEl("table", { class: "data-table rj-receptions" }, [
          rjEl("thead", {}, rjEl("tr", {}, [rjEl("th", { text: "Date" }), rjEl("th", { text: "Fournisseur" }), rjEl("th", { text: "Réservoir" }), rjEl("th", { class: "cell-num", text: "Quantité (L)" }), rjEl("th", { text: "" })])),
          rjEl("tbody", {}, rows)
        ]))
      : rjEl("p", { class: "rj-hint", text: "Aucune réception pour cette journée." })
  ]);
}

/** Recalcul complet quand une réception change (les colonnes Réception bougent). */
function rjRefreshAll() {
  const r = computeRapportJournalier();
  // Les lignes date / fournisseur de réception changent aussi : on redessine
  // la grille seule (les champs de réception, hors grille, gardent le focus).
  const gridBox = document.getElementById("rj-grid-box");
  if (gridBox) gridBox.replaceChildren(rjRenderGrid(r));
  rjRenderMessages(r);
}

function rjRenderConfirm(r) {
  const s = RapportJournalierState;
  if (!s.confirming) return null;
  return rjEl("div", { class: "rj-confirm", role: "alertdialog", "aria-labelledby": "rj-confirm-title" }, [
    rjEl("div", { id: "rj-confirm-title", class: "rj-confirm__title", text: `Clôturer la journée du ${rapportFrDate(r.date)} ?` }),
    rjEl("p", { text: "Les stocks de fermeture saisis seront enregistrés dans FormSolution, les quantités consommées et vanne remises à 0, et l'index de début de chaque pompe remplacé par son index de fin. Cette action ne peut pas être annulée depuis le Monitor. Le PDF du rapport sera téléchargé." }),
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
    if (s.source) parts.push(`Tables : ${s.source}`);
    info.textContent = parts.join(" · ");
  }

  if (s.loading && !s.etat) {
    box.replaceChildren(rjEl("div", { class: "block-state" }, [rjEl("i", { class: "bi bi-arrow-repeat rj-spin", "aria-hidden": "true" }), " Lecture des cuves et des pompes…"]));
    return;
  }
  if (s.error && !s.etat) {
    box.replaceChildren(rjEl("div", { class: "block-state" }, [
      rjEl("p", { text: s.error }),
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
    rjRenderReceptions(),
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
      receptions: rapport.receptions.map((r) => ({ date: r.date, fournisseur: String(r.fournisseur || "").trim(), reservoir: r.reservoir, quantite: r.litres })),
      observations: rapport.observations,
      etat: s.etat
    });
    s.confirming = false;
    notify(`Journée du ${rapportFrDate(rapport.date)} clôturée.`, "success");
    // Le PDF reprend le rapport tel qu'il était affiché, avant la remise à zéro.
    await generateRapportJournalierPdf(rapport, { final: true });
    s.jauges = {};
    s.litres = {};
    s.receptions = [];
    s.observations = "";
    s.date = rjToday();
  } catch (e) {
    notify(e.message || "La clôture a échoué.", "error", { duration: 12000 });
    if (e.status === 409) s.confirming = false;
  } finally {
    s.closing = false;
    await loadRapportJournalier(true);
  }
}

/* ───────── PDF (même grille que le formulaire papier) ───────── */

async function generateRapportJournalierPdf(r = computeRapportJournalier(), { final = false } = {}) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const margins = await applyPdfPageTemplate(doc, "landscape");
  const pageWidth = doc.internal.pageSize.getWidth();
  const usable = pageWidth - margins.left - margins.right;
  const t = (v) => cleanPdfCellText(v);
  const n = (v) => t(rjFmt(v));

  let y = margins.top;
  doc.setFont(undefined, "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 40, 120);
  doc.text(t(`RAPPORT JOURNALIER DE CONSOMMATION DE CARBURANT DU ${rapportFrDate(r.date)}`), margins.left, y);
  if (!final) {
    doc.setFontSize(9);
    doc.setTextColor(200, 30, 60);
    doc.text("APERÇU — journée non clôturée", pageWidth - margins.right, y, { align: "right" });
  }
  doc.setTextColor(0);
  y += 8;

  const lineColor = [40, 60, 150];
  const grid = {
    theme: "grid",
    styles: { fontSize: 7.5, cellPadding: 2.6, lineColor, lineWidth: 0.6, textColor: 20, overflow: "linebreak" },
    headStyles: { fillColor: [232, 239, 253], textColor: [20, 40, 120], fontStyle: "bold", lineColor, lineWidth: 0.6 },
    margin: { left: margins.left, right: margins.right, top: margins.top, bottom: margins.bottom }
  };

  // Index des pompes : POMPE1 | INDEX DÉBUT (A) | INDEX FIN (B) | POMPE2 | (C) | (D)
  const pompeCells = [];
  r.pompes.forEach((p, i) => {
    const a = String.fromCharCode(65 + i * 2);
    const b = String.fromCharCode(66 + i * 2);
    pompeCells.push(
      { content: t(p.label.toUpperCase()), styles: { fontStyle: "bold" } },
      t(`INDEX DÉBUT (${a}) : ${rjFmt(p.debut)}`),
      t(`INDEX FIN (${b}) : ${rjFmt(p.fin)}`)
    );
  });
  if (pompeCells.length) {
    doc.autoTable({ ...grid, startY: y + 4, body: [pompeCells] });
    y = doc.lastAutoTable.finalY;
  }

  const cols = r.colonnes;
  const labelWidth = 175;
  const columnStyles = { 0: { cellWidth: labelWidth, fontStyle: "bold" } };
  const valueWidth = (usable - labelWidth) / (cols.length + 1);
  for (let i = 1; i <= cols.length + 1; i++) columnStyles[i] = { cellWidth: valueWidth, halign: "right" };

  const row = (label, key) => [t(label), ...cols.map((c) => n(c[key])), n(r.total[key])];
  const totalOnly = (label, value) => [t(label), ...cols.map(() => ""), n(value)];
  const textRow = (label, key) => [t(label), ...cols.map((c) => ({ content: t(c[key] || ""), styles: { halign: "left" } })), ""];
  const body = [
    row("STOCK THÉORIQUE (1)", "theorique"),
    row("STOCK D'OUVERTURE (2)", "ouverture"),
    row("QTÉ ORDONNÉE CONSOMMÉE (3)", "ordonnee"),
    row("QTÉ CONSOMMÉE (VANNE) (4)", "vanne"),
    ...r.pompes.map((p, i) => totalOnly(`CONSO INDEX (5) — P${i + 1} ${i === 0 ? "(B)-(A)" : i === 1 ? "(D)-(C)" : ""}`, p.conso)),
    totalOnly("ÉCART POMPISTE (6) = (3)-(5)", r.ecartPompiste),
    textRow("RÉCEPTION (7) — DATE", "receptionDates"),
    textRow("RÉCEPTION (7) — FOURNISSEUR", "receptionFournisseurs"),
    row("RÉCEPTION (7) — QUANTITÉ", "reception"),
    [t("JAUGE (CM) (8)"), ...cols.map((c) => (c.hasJauge ? t(rjFmt(c.jauge, c.jauge !== null && !Number.isInteger(c.jauge) ? 1 : 0)) : "—")), ""],
    row("QUANTITÉ (L) (9)", "quantite"),
    row("STOCK DE FERMETURE (10)", "fermeture"),
    row("ÉCART THÉO (11) = (10)+(3)+(4)-(2)-(7)", "ecartTheo")
  ];
  doc.autoTable({
    ...grid,
    startY: y + 6,
    head: [[t("CUVE"), ...cols.map((c) => t(c.label.toUpperCase())), "TOTAL"]],
    body,
    columnStyles,
    didParseCell: (data) => {
      if (data.section === "head" && data.column.index > 0) data.cell.styles.halign = "right";
      if (data.section === "body" && data.column.index === cols.length + 1) data.cell.styles.fontStyle = "bold";
    }
  });
  y = doc.lastAutoTable.finalY;

  doc.autoTable({
    ...grid,
    startY: y + 6,
    head: [[{ content: "OBSERVATIONS", styles: { halign: "center" } }]],
    body: [[{ content: t(r.observations || " "), styles: { minCellHeight: 34 } }]]
  });
  y = doc.lastAutoTable.finalY;

  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + 40 > pageHeight - margins.bottom) {
    doc.addPage();
    y = margins.top;
  }
  doc.setFont(undefined, "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(20, 40, 120);
  doc.text("POMPISTE", margins.left, y + 16);
  doc.text("CONTRÔLEUR", pageWidth - margins.right, y + 16, { align: "right" });
  doc.setFont(undefined, "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(120);
  const now = new Date();
  const user = RapportJournalierState.user;
  doc.text(
    t(`${final ? "Journée clôturée" : "Aperçu généré"} le ${now.toLocaleDateString("fr-FR")} à ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}${user && user.name ? ` par ${user.name}` : ""}`),
    pageWidth / 2,
    y + 16,
    { align: "center" }
  );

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
