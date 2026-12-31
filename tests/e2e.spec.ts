import { promises as fs } from "node:fs";
import zlib from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

// Globales de l'application, utilisées à l'intérieur de page.evaluate().
declare const Store: any;
declare const computeAlerts: any;
declare const recomputeAlerts: () => void;
declare const ColumnManager: any;
declare const FacturesState: any;
declare const PeriodState: any;

// Chaque test utilise sa propre "IP" (x-forwarded-for) pour isoler le limiteur de débit.
let n = 0;
const MOCK = "http://localhost:9444/__mock";
const loaded = (page: Page) =>
  expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });
const statusText = (page: Page) => page.locator(".sidebar__status-text");
async function openApp(page: Page, hash = "") {
  await login(page);
  await page.waitForURL("**/");
  if (hash) await page.goto("/" + hash);
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await loaded(page);
}
async function pickPeriod(page: Page, label: string) {
  await page.click("#period-btn");
  await page.click(`#period-dropdown [data-period="${label}"]`);
}
test.beforeEach(async ({ context, request }) => {
  await request.get(`${MOCK}/config?delay=0`);
  n += 1;
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.0.0.${n}` });
});

async function login(page: Page, user = "demo", pass = "demo") {
  await page.goto("/login");
  await page.fill("#username", user);
  await page.fill("#password", pass);
  await page.click(".btn-login");
}

test("en-têtes de sécurité présents", async ({ request }) => {
  const r = await request.get("/login");
  const h = r.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).not.toContain("cdn.jsdelivr");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBeTruthy();
});

test("le dashboard est protégé côté serveur", async ({ request }) => {
  for (const path of ["/"]) {
    const r = await request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(307);
    expect(r.headers()["location"]).toContain("/login");
  }
});

test("le proxy n'accepte que la liste blanche en GET", async ({ request }) => {
  expect((await request.get("/api/rest/admin/users")).status()).toBe(404);
  expect((await request.get("/api/rest/view/../auth/me/x")).status()).toBe(404);
  expect((await request.post("/api/rest/auth/me", { data: {} })).status()).toBe(405);
  expect((await request.get("/api/rest/view/facturation/query")).status()).toBe(401); // sans cookie -> upstream 401
});

test("mauvais mot de passe : message, pas de session", async ({ page, context }) => {
  await login(page, "demo", "mauvais");
  await expect(page.locator("#login-error")).toBeVisible();
  await expect(page.locator("#login-error")).toContainText("incorrect");
  expect(page.url()).toContain("/login");
  expect((await context.cookies()).map((c) => c.name)).not.toContain("jtm_session");
});

test("login, dashboard sans violation CSP, puis déconnexion", async ({ page, context }) => {
  const violations: string[] = [];
  const external: string[] = [];
  page.on("console", (m) => {
    // /_vercel/* (Analytics) n'existe que sur Vercel : 404 normal en local.
    if (/Content Security Policy|Refused to/i.test(m.text()) && !m.text().includes("/_vercel/"))
      violations.push(m.text().slice(0, 160));
  });
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["localhost", "fonts.googleapis.com", "fonts.gstatic.com"].some((h) => u.hostname.endsWith(h)) && u.protocol.startsWith("http"))
      external.push(r.url());
  });

  await login(page);
  await page.waitForURL("**/");
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");

  const cookies = await context.cookies();
  const names = cookies.map((c) => c.name);
  expect(names).toContain("jtm_session");
  expect(cookies.find((c) => c.name === "JSESSIONID")?.httpOnly).toBe(true);
  expect(cookies.find((c) => c.name === "JSESSIONID")?.sameSite).toBe("Lax");

  // librairies locales chargées, jsPDF PAS encore (chargé à la demande)
  expect(await page.evaluate(() => typeof (window as any).bootstrap + typeof (window as any).Chart + typeof (window as any).L))
    .toBe("objectfunctionundefined"); // Leaflet (carte) supprimé
  expect(await page.evaluate(() => typeof (window as any).jspdf)).toBe("undefined");
  expect(await page.evaluate(async () => {
    const ok = await (window as any).ensurePdfLibs();
    const doc = new (window as any).jspdf.jsPDF();
    return ok && typeof doc.autoTable === "function";
  })).toBe(true);

  expect(violations).toEqual([]);
  expect(external).toEqual([]);

  await page.evaluate(() => (window as any).logout());
  await page.waitForURL("**/login");
  expect((await context.cookies()).map((c) => c.name)).not.toContain("jtm_session");
  await page.goto("/");
  expect(page.url()).toContain("/login");
});

test("session expirée : retour au login avec message", async ({ page, context }) => {
  await login(page);
  await page.waitForURL("**/");
  await page.waitForFunction(() => typeof (window as any).fetchWithCookies === "function");
  await context.clearCookies({ name: "JSESSIONID" });
  // la page se redirige pendant l'appel : le contexte d'exécution est détruit, ce qui est attendu
  await page.evaluate(() => (window as any).fetchWithCookies("/api/rest/view/x/query").catch(() => {})).catch(() => {});
  await page.waitForURL("**/login?expired=1");
  await expect(page.locator("#login-error")).toContainText("expiré");
  expect((await context.cookies()).map((c) => c.name)).not.toContain("jtm_session");
});

test("limitation des tentatives de connexion", async ({ request }) => {
  let last = 0;
  for (let i = 0; i < 9; i++) {
    last = (await request.post("/api/login", { data: { username: "demo", password: "x" + i } })).status();
  }
  expect(last).toBe(429);
  const r = await request.post("/api/login", { data: { username: "demo", password: "demo" } });
  expect(r.status()).toBe(429);
  expect(r.headers()["retry-after"]).toBeTruthy();
});

test("login : origine étrangère refusée (CSRF)", async ({ request }) => {
  const r = await request.post("/api/login", {
    headers: { origin: "https://evil.example" },
    data: { username: "demo", password: "demo" },
  });
  expect(r.status()).toBe(403);
});

// ───────── Chargement : skeleton, grisé, badge, auto-refresh ─────────

test("« À propos » a disparu", async ({ page }) => {
  await login(page);
  await page.waitForURL("**/");
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  expect(await page.locator("#btn-about, #tab-about, #about-content").count()).toBe(0);
  expect(await page.evaluate(() => typeof (window as any).initAbout)).toBe("undefined");
  expect(await page.evaluate(() => document.body.textContent?.includes("À propos"))).toBe(false);
});

test("skeleton au 1er chargement, puis badge « Mis à jour à »", async ({ page, request }) => {
  await request.get(`${MOCK}/config?delay=900`);
  await login(page);
  await page.waitForURL("**/");

  // Skeleton : classe posée dès le rendu serveur, état annoncé
  await expect(page.locator("body")).toHaveClass(/is-loading--initial/);
  await expect(page.locator(".main-zone")).toHaveAttribute("aria-busy", "true");
  // Formes adaptées au contenu, titres et en-têtes restés visibles
  const chart = page.locator('#tab-dashboard [data-skel="bars"]').first();
  expect(await chart.evaluate((el) => getComputedStyle(el, "::after").content)).toBe('""');
  expect(await chart.locator("canvas").evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
  await expect(page.locator("#app-summary-grid > .skel-card")).toHaveCount(6);
  await expect(page.locator("#app-summary-grid > .skel-card").first()).toContainText("Commandes");
  await expect(page.locator("#tbody-voyages > tr.skel-row")).toHaveCount(10);
  await expect(page.locator("#tab-dashboard .panel__title").first()).toBeVisible();
  await expect(page.locator(".sidebar__status-text")).toContainText(/Chargement/);
  await expect(page.locator(".sidebar__status")).toHaveClass(/sidebar__status--loading/);

  // Fin du chargement : skeleton retiré, badge à l'heure
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });
  await expect(page.locator(".main-zone")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator(".sidebar__status-text")).toContainText(/Mis à jour à \d{2}:\d{2}/);
  expect(await page.locator("body").textContent()).not.toContain("Système opérationnel");
  expect(await page.locator("#update-badge, .live-badge").count()).toBe(0);
  expect(await page.locator("[data-skel-node]").count()).toBe(0);
  expect(await chart.evaluate((el) => getComputedStyle(el, "::after").content)).not.toBe('""');
  await expect(page.locator("#app-summary-grid > .app-summary-card[data-tab]")).toHaveCount(6);
});

test("« Actualiser » : données grisées (pas de skeleton) pendant le rechargement", async ({ page, request }) => {
  await login(page);
  await page.waitForURL("**/");
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });

  await request.get(`${MOCK}/config?delay=900`);
  await page.locator(".sidebar__refresh").click();
  await expect(page.locator("body")).toHaveClass(/is-loading--refresh/);
  await expect(page.locator("body")).not.toHaveClass(/is-loading--initial/);
  await expect(page.locator(".sidebar__status-text")).toContainText("Actualisation");
  await expect
    .poll(() => page.locator("#tab-dashboard .panel__body").first().evaluate((el) => getComputedStyle(el).opacity))
    .toBe("0.5"); // après la transition de 0,2 s
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });
  await expect(page.locator(".sidebar__status-text")).toContainText(/Mis à jour à/);
});

test("aucun rechargement automatique (ni minuteur, ni retour sur l'onglet)", async ({ page, request }) => {
  await page.clock.install();
  await login(page);
  await page.waitForURL("**/");
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });

  const count = async () => (await (await request.get(`${MOCK}/stats`)).json()).views as number;
  const before = await count();
  expect(before).toBeGreaterThan(0);

  await page.clock.fastForward(20 * 60_000); // 20 minutes plus tard : rien ne doit partir
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(800);
  expect(await count()).toBe(before);

  // le rechargement manuel, lui, fonctionne toujours
  await page.locator(".sidebar__refresh").click();
  await expect.poll(count, { timeout: 10_000 }).toBeGreaterThan(before);
});

// ───────── Statut, erreurs partielles, cache, URL, a11y, notifications ─────────

test("échec partiel : bandeau, statut « Données partielles », puis Réessayer", async ({ page, request }) => {
  await request.get(`${MOCK}/config?fail=caisse`);
  await openApp(page);
  await expect(page.locator("#partial-banner")).toBeVisible();
  await expect(page.locator("#partial-banner")).toContainText("Caisse");
  await expect(statusText(page)).toContainText("Données partielles");
  await expect(page.locator(".sidebar__status")).toHaveClass(/sidebar__status--warning/);
  // Blocs de la page Caisse : « Données indisponibles » ; carte Caisse : « — » ;
  // blocs du tableau de bord à sources multiples (flux…) : aucune note.
  await expect(page.locator('#app-summary-grid [data-tab="caisse"] .app-summary-card__metric-value').first()).toHaveText("—");
  await expect(page.locator("#tab-dashboard .block-state")).toHaveCount(0);
  await expect(page.locator("#kpi-caisse")).toHaveClass(/is-unavailable/);
  await expect(page.locator("#tab-caisse .block-state")).toHaveCount(3); // KPI, graphique, tableau
  await expect(page.locator("#tab-caisse .block-state").first()).toContainText("Données indisponibles");

  await request.get(`${MOCK}/config?fail=`); // le service revient
  await page.click('#partial-banner [data-action="refresh"]');
  await expect(page.locator("#partial-banner")).toBeHidden({ timeout: 15_000 });
  await expect(statusText(page)).toContainText(/Mis à jour à/);
  await expect(page.locator(".block-state")).toHaveCount(0);
  await expect(page.locator("#kpi-caisse")).not.toHaveClass(/is-unavailable/);
});

test("échec Facturation (factures du Monitor illisibles) : signalé seulement sur sa page", async ({ page, request }) => {
  await request.get(`${MOCK}/config?fail=jtrucks_factures_emises`);
  await openApp(page);
  await expect(page.locator("#partial-banner")).toBeHidden();
  await expect(statusText(page)).toContainText(/Mis à jour à/);
  await expect(page.locator('#app-summary-grid [data-tab="facturation"] .app-summary-card__metric-value').first()).toHaveText("—");
  await expect(page.locator("#tab-dashboard .block-state")).toHaveCount(0);
  await expect(page.locator("#kpi-facturation")).toHaveClass(/is-unavailable/);
  await expect(page.locator("#fc-body .block-state")).toHaveCount(1); // panneau des factures : erreur et « Réessayer »
  await request.get(`${MOCK}/config?fail=`);
});

test("facture rejetée : reprise en brouillon, marquage, focus et blocs gardés, infos des lignes ajoutées", async ({ page }) => {
  await openApp(page, "#tab=facturation");
  await page.evaluate(() => {
    const w = window as any;
    FacturesState.user = { login: "demo", canEdit: true };
    FacturesState.factures = [{
      id: 9, reference: "004/26/GUI/-G", type: "Globale", statut: "REJETEE", client: "GUINNESS", codeClient: "GUI", factureLiee: "",
      totaux: { net_a_payer: 1000 }, dateEcheance: "2027-01-30", createdBy: "autre", createdAt: "2026-12-31T08:00:00Z",
      emittedBy: "autre", emittedAt: "2026-12-31T09:00:00Z",
      contenu: { client: { nom: "GUINNESS", code: "GUI" }, lignes: [], infos: { marquage: "", delai_paiement: 30 }, perso: w.fcDefaultPerso("Globale"), emission: { sequence: 4, numero: "004", date: "2026-12-31" } },
    }];
    FacturesState.suivi = { disponible: true, evenements: [] };
    FacturesState.loaded = true;
    w.renderFactures();
  });
  await page.locator("#fc-list button", { hasText: "Reprendre" }).click();
  await expect(page.locator(".fc-reprise")).toContainText("004A/26/GUI/-G");
  expect(await page.evaluate(() => [FacturesState.editor.id, FacturesState.editor.infos.marquage, FacturesState.editor.reprise.facture_id])).toEqual([null, "A", 9]);
  await expect(page.locator('#fc-editor [aria-label="Client"]')).toBeDisabled();

  // « Nom du client sur la facture » est dans les coordonnées ; pied de page proposé
  await page.locator('details[data-fc-key="coordonnees"] > summary').click();
  await expect(page.locator('details[data-fc-key="coordonnees"] .fc-field__label').first()).toHaveText("Nom du client sur la facture");
  await page.locator('details[data-fc-key="perso"] > summary').click();
  await expect(page.locator('details[data-fc-key="perso"]')).toContainText("Numéro de page");

  // Flèche « Descendre » : le bloc reste ouvert et la flèche garde le focus
  const key = await page.locator(".fc-colorder__item").nth(1).getAttribute("data-key");
  await page.locator(`[data-fc-focus="coldown:${key}"]`).click();
  await expect(page.locator('details[data-fc-key="perso"]')).toHaveAttribute("open", "");
  await expect(page.locator('details[data-fc-key="coordonnees"]')).toHaveAttribute("open", "");
  await expect(page.locator(".fc-colorder__item").nth(2)).toHaveAttribute("data-key", key!);
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.fcFocus)).toBe(`coldown:${key}`);

  // Lignes ajoutées (pro-forma) : informations saisissables, envoyées avec la ligne
  await page.evaluate(() => {
    const w = window as any;
    FacturesState.editor = null;
    const e = w.fcNewEditor("Proforma");
    e.lignes = [w.fcManualLine()];
    e.perso.colonnes = [...e.perso.colonnes, "reference_source"];
    w.fcSetCols("lignes", ["reference_source", "date_chargement", "immatriculation", "description", "unite", "prix_unitaire", "quantite"]);
    w.fcOpenEditor(e);
  });
  const imm = page.locator('.fc-info-input[aria-label="Immatriculation (ligne ajoutée)"]');
  await imm.fill("LT 123 AB");
  await expect(page.locator('.fc-info-input[aria-label="Date chargement (ligne ajoutée)"]')).toHaveAttribute("type", "date");
  expect(await page.evaluate(() => (window as any).fcPayload(FacturesState.editor).lignes[0].infos)).toEqual({ immatriculation: "LT 123 AB" });
});

test("facturation recalculée sur les factures du Monitor (KPI, carte, Finance, alertes)", async ({ page }) => {
  await openApp(page);
  const res = await page.evaluate(() => {
    const w = window as any;
    const day = (n: number) => w.fmDayKey(new Date(Date.now() + n * 86400000));
    const f = (id: number, type: string, statut: string, net: number, emission: number, echeance: number) => ({
      id, reference: `00${id}/26/GUI/-G`, type, statut, client: "GUINNESS", codeClient: "GUI", factureLiee: "",
      totaux: { net_a_payer: net }, dateEcheance: day(echeance), createdBy: "demo", createdAt: day(emission) + "T08:00:00Z",
      emittedBy: "demo", emittedAt: day(emission) + "T09:00:00Z", contenu: {},
    });
    FacturesState.factures = [
      f(1, "Globale", "EMISE", 1000, 0, 30), // non payée
      f(2, "Globale", "EMISE", 500, -40, -35), // échue depuis 35 j : critique, payée en partie
      f(3, "Avance", "EMISE", 300, -2, 28), // payée
      f(4, "Globale", "REJETEE", 800, -1, 29), // rejetée
      f(5, "Proforma", "EMISE", 9999, 0, 30), // pro-forma : ignorée
      f(6, "Globale", "BROUILLON", 9999, 0, 30), // brouillon : ignoré
      f(7, "Globale", "EMISE", 700, -200, -170), // hors période (Aujourd'hui… 7 jours) mais alerte
    ];
    FacturesState.suivi = { disponible: true, evenements: [
      { id: 1, facture_id: 2, type: "PAIEMENT", date: day(-1), montant: 200 },
      { id: 2, facture_id: 3, type: "PAIEMENT", date: day(-1), montant: 300 },
    ] };
    FacturesState.loaded = true;
    PeriodState.label = "7 derniers jours";
    PeriodState.customFrom = PeriodState.customTo = null;
    w.fmSyncStore();
    const k = w.fmKpis(Store.data.factures);
    const alerts = computeAlerts().filter((a: any) => a.type === "facturation").map((a: any) => `${a.rule}:${a.ref}:${a.severity}`).sort();
    return { periode: Store.data.factures.length, toutes: Store.data.factures_global.length, emises: k.emises.montant, paye: k.paye.montant, reste: k.reste.montant, echues: k.echues.montant, finance: w.computeFinances().factTTC, alerts };
  });
  expect(res.periode).toBe(3); // 1, 3, 4 (la 2 est émise il y a 40 j, la 7 il y a 200 j)
  expect(res.toutes).toBe(5); // sans pro-forma ni brouillon
  expect(res.emises).toBe(1300); // 1 + 3, rejetée exclue
  expect(res.paye).toBe(300);
  expect(res.reste).toBe(1000);
  expect(res.echues).toBe(0);
  expect(res.finance).toBe(1300);
  expect(res.alerts).toEqual(["facture_non_payee:002/26/GUI/-G:danger", "facture_non_payee:007/26/GUI/-G:danger", "facture_refusee:004/26/GUI/-G:danger"]);
});

test("échec total : statut « Échec », notification avec Réessayer", async ({ page, request }) => {
  await request.get(`${MOCK}/config?fail=*`);
  await openApp(page);
  await expect(statusText(page)).toContainText("Échec du chargement");
  await expect(page.locator(".sidebar__status")).toHaveClass(/sidebar__status--error/);
  const toast = page.locator('.app-toast--error[role="alert"]');
  await expect(toast).toContainText("Impossible de charger les données");

  await request.get(`${MOCK}/config?fail=`);
  await toast.getByRole("button", { name: "Réessayer" }).click();
  await expect(statusText(page)).toContainText(/Mis à jour à/, { timeout: 15_000 });
  await expect(toast).toHaveCount(0);
});

test("cache par période : retour instantané, « Actualiser » force le rechargement", async ({ page, request }) => {
  await openApp(page);
  const count = async () => (await (await request.get(`${MOCK}/stats`)).json()).views as number;
  const c0 = await count();

  await pickPeriod(page, "Hier");
  await loaded(page);
  const c1 = await count();
  expect(c1).toBeGreaterThan(c0); // nouvelle période : requêtes réseau

  await pickPeriod(page, "Aujourd'hui");
  await loaded(page);
  await page.waitForTimeout(400);
  expect(await count()).toBe(c1); // déjà chargée : aucune requête
  await expect(statusText(page)).toContainText(/Mis à jour à/);

  await page.locator(".sidebar__refresh").click();
  await expect.poll(count, { timeout: 10_000 }).toBeGreaterThan(c1);
});

test("onglet et période dans l'URL, précédent/suivant, menu replié mémorisé", async ({ page }) => {
  await openApp(page);
  expect(page.url()).not.toContain("#");

  await page.click('.sidebar .nav-link[data-tab="statistiques"]');
  expect(page.url()).toContain("#tab=statistiques");
  await expect(page.locator('.nav-link[data-tab="statistiques"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#tab-statistiques")).toBeVisible();
  expect(await page.title()).toContain("Statistiques");

  await page.goBack();
  await expect(page.locator("#tab-dashboard")).toBeVisible();
  await expect(page.locator("#tab-statistiques")).toBeHidden();
  await page.goForward();
  await expect(page.locator("#tab-statistiques")).toBeVisible();

  await pickPeriod(page, "Hier");
  await loaded(page);
  expect(page.url()).toContain("p=Hier");
  await page.click("#sidebar-toggle");
  await expect(page.locator("#sidebar")).toHaveClass(/collapsed/);

  await page.reload(); // l'état doit survivre au rechargement
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await expect(page.locator("#tab-statistiques")).toBeVisible();
  await expect(page.locator("#period-label")).toHaveText("Hier");
  await expect(page.locator("#sidebar")).toHaveClass(/collapsed/);
});

test("période personnalisée dans l'URL", async ({ page }) => {
  await openApp(page, "#tab=facturation&p=Personnalis%C3%A9&du=2026-10-01&au=2026-10-20");
  await expect(page.locator("#tab-facturation")).toBeVisible();
  await expect(page.locator("#period-label")).toHaveText("2026-10-01 → 2026-10-20");
  await page.waitForTimeout(300);
  expect(page.url()).toContain("du=2026-10-01");
});

test("recherche : délai de frappe (un seul évènement après la pause)", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const i = document.createElement("input");
    i.type = "search"; i.id = "t-search";
    (window as any).__n = 0;
    i.addEventListener("input", () => { (window as any).__n++; });
    document.body.appendChild(i);
    i.focus();
  });
  await page.keyboard.type("abcde");
  expect(await page.evaluate(() => (window as any).__n)).toBe(0);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).__n)).toBe(1);
});

test("génération PDF : bouton occupé pendant, libéré après", async ({ page }) => {
  await openApp(page);
  const states = await page.evaluate(async () => {
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.click(); // mémorisé comme dernier bouton cliqué
    const p = (window as any).generateAndDownloadPdf(["A", "B"], [["1", "2"]], "Test", "");
    const during = btn.classList.contains("is-busy") && btn.disabled;
    await p.catch(() => {});
    return { during, after: btn.classList.contains("is-busy") || btn.disabled };
  });
  expect(states).toEqual({ during: true, after: false });
});

test("notifications : plus d'alert(), toasts accessibles", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss(); });
  await openApp(page);

  await exportAs(page, "#btn-voyages-recents-csv", "csv"); // aucune donnée -> avant : alert()
  await expect(page.locator('.app-toast--warning[role="status"]')).toContainText("Aucune donnée à exporter");
  expect(dialogs).toEqual([]);

  await page.evaluate(() => { (window as any).notify("Erreur test", "error"); (window as any).notify("Erreur test", "error"); });
  await expect(page.locator('.app-toast--error[role="alert"]')).toHaveCount(1); // pas de doublon
  await page.getByRole("button", { name: "Fermer la notification" }).last().click();
  await expect(page.locator(".app-toast--error")).toHaveCount(0);
});

test("accessibilité : lien d'évitement et touche Échap", async ({ page }) => {
  await openApp(page);
  await page.focus(".skip-link");
  await expect(page.locator(".skip-link")).toBeInViewport();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main-content");
  expect(page.url()).not.toContain("main-content");

  await page.click("#period-btn");
  await expect(page.locator("#period-dropdown")).toHaveClass(/open/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#period-dropdown")).not.toHaveClass(/open/);
});

// ───────── Pas d'affichage furtif, date et Actualiser repositionnés ─────────

// Polices Google (CSS externe) : simulées pour que le test ne dépende pas du réseau.
async function stubFonts(page: Page) {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) =>
    r.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

test("pas d'affichage furtif du dashboard sans session navigateur", async ({ page, context }) => {
  // Cookie serveur présent (autre onglet) mais sessionStorage vide : avant, la page s'affichait
  // jusqu'au chargement des scripts. On retarde les scripts JS de l'application de 3 s pour le prouver (le CSS n'est pas retardé : un script placé après une feuille de style attend qu'elle soit chargée).
  await stubFonts(page);
  await context.addCookies([{ name: "jtm_session", value: "1", url: "http://localhost:3200" }]);
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await page.waitForURL("**/login", { timeout: 2000, waitUntil: "commit" }); // redirigé par le script de garde, sans attendre les scripts retardés
});

test("page de login : pas d'affichage furtif quand on est déjà connecté", async ({ page, context }) => {
  await stubFonts(page);
  await context.addCookies([{ name: "jtm_session", value: "1", url: "http://localhost:3200" }]);
  await page.addInitScript(() => sessionStorage.setItem("jtm-auth", "1"));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.goto("/login", { waitUntil: "commit" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 2000, waitUntil: "commit" });
});

test("drapeau local périmé : pas de boucle de redirection", async ({ page }) => {
  // Drapeau « connecté » dans le navigateur mais aucun cookie serveur.
  await page.addInitScript(() => sessionStorage.setItem("jtm-auth", "1"));
  await page.goto("/");
  await expect(page.locator("#login-form")).toBeVisible();
  expect(page.url()).toContain("/login?auth=required");
  expect(await page.evaluate(() => sessionStorage.getItem("jtm-auth"))).toBeNull();
});

test("date près du sélecteur de période, Actualiser près du statut", async ({ page }) => {
  await openApp(page);

  // Date : un seul bloc, dans la barre supérieure, à côté du sélecteur — plus dans les en-têtes de page
  const ctx = page.locator(".topbar .period-context");
  await expect(ctx).toBeVisible();
  await expect(ctx).toContainText(/\d{4}/); // ex. « 25 octobre 2026 »
  expect(await page.locator(".page-header .period-context").count()).toBe(0);
  const [a, b] = await Promise.all([ctx.boundingBox(), page.locator("#period-btn").boundingBox()]);
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(8); // même ligne
  expect(b!.x - (a!.x + a!.width)).toBeLessThan(24); // collés

  // le texte suit la période, y compris sur un autre onglet
  await pickPeriod(page, "Hier");
  await loaded(page);
  await page.click('.sidebar .nav-link[data-tab="facturation"]');
  const yesterday = await ctx.textContent();
  expect(yesterday).not.toBe("");
  expect(await page.locator(".topbar .period-context").count()).toBe(1);

  // Actualiser : dans le statut de la barre latérale, plus dans les en-têtes
  expect(await page.locator(".page-header [data-action='refresh']").count()).toBe(0);
  const btn = page.locator(".sidebar__status .sidebar__refresh");
  await expect(btn).toBeVisible();
  const [s1, s2] = await Promise.all([page.locator(".sidebar__status-text").boundingBox(), btn.boundingBox()]);
  expect(Math.abs((s1!.y + s1!.height / 2) - (s2!.y + s2!.height / 2))).toBeLessThan(8);
  await expect(btn).toHaveAttribute("aria-label", "Actualiser les données");
});

// ───────── Bloc utilisateur de la barre latérale et badges « temps réel » supprimés ─────────

test("plus de bloc utilisateur dans la barre latérale, ni de badge « Temps réel »", async ({ page }) => {
  const jsErrors: string[] = [];
  page.on("pageerror", (e) => jsErrors.push(e.message));
  await openApp(page);

  // Barre latérale : seul le statut reste en pied de page
  expect(await page.locator(".sidebar__user, #sidebar-fullname, #sidebar-username, .sidebar .sidebar__avatar").count()).toBe(0);
  await expect(page.locator(".sidebar__footer .sidebar__status")).toBeVisible();

  // Le menu utilisateur de la barre supérieure fonctionne toujours (déconnexion accessible)
  await expect(page.locator("#topbar-fullname")).toHaveText("Demo User");
  await page.click("#btn-user-menu");
  await expect(page.locator("#btn-logout")).toBeVisible();
  await page.keyboard.press("Escape");

  // Aucun badge « Temps réel », ni sur le tableau de bord ni sur Exploitation
  for (const tab of ["dashboard", "exploitation"]) {
    await page.click(`.sidebar .nav-link[data-tab="${tab}"]`);
    await expect(page.locator(`#tab-${tab}`)).toBeVisible();
    await expect(page.getByText("Temps réel", { exact: true })).toHaveCount(0);
    expect(await page.locator(".realtime-pill, .exploit-resource__pill, .live-badge").count()).toBe(0);
  }
  expect(jsErrors.filter((m) => /null/.test(m))).toEqual([]); // plus d'accès à des éléments supprimés
});

// ───────── Tableaux : colonnes prioritaires, cartes mobiles, exports à cases ─────────

/** Injecte N commandes réalistes (26 champs) dans le VRAI moteur de tableaux (comme apps.js). */
async function seedCommandes(page: Page, n = 3) {
  await page.evaluate((count) => {
    const rows = Array.from({ length: count }, (_, i) => ({
      statut: i % 3 === 0 ? "VALIDE" : i % 3 === 1 ? "ENCOURS" : "REJETE",
      numero_commande: `CMD-${String(i + 1).padStart(4, "0")}`,
      client_nom: `Client ${i + 1}`,
      description_commande: `Transport lot ${i + 1}`,
      date_commande: "2026-10-20",
      lieu_chargement: "Douala",
      lieu_livraison: "Yaoundé",
      date_chargement: "2026-10-21",
      date_livraison: "2026-10-23",
      montant: 1250000 + i,
      commercial_observations: "RAS",
      marchandise: "Ciment",
      poids_total: "30 t",
      incoterm: "EXW",
      mode_paiement: "VIREMENT",
      reference_client: `RC-${i}`,
      contact_client: "690000000",
      transitaire: "TRANS SARL",
      zone: "Littoral",
      priorite: "Normale",
      valideur: "J. Dupont",
      date_validation: "2026-10-20",
      numero_bl: `BL-${i}`,
      lastUpdate: "2026-10-25T10:00:00",
    }));
    (window as any).initPaginatedDynamicTable({
      theadId: "thead-commande", tbodyId: "tbody-commande", searchInputId: "search-commande",
      countId: "search-commande-count", paginationId: "pagination-commande", rows,
      moduleKey: "commande_principale", pageSize: 100,
      csvBtnId: "btn-commande-csv", pdfBtnId: "btn-commande-pdf", title: "Commandes",
    });
  }, n);
}
async function openCommandes(page: Page, n = 3) {
  await openApp(page);
  await page.evaluate(() => (window as any).switchTab("commande")); // le menu est replié sur tablette/mobile
  await seedCommandes(page, n);
  await expect(page.locator("#tbody-commande > tr").first()).toBeVisible();
}
const shownHeaders = (page: Page, tbody = "commande") =>
  page.locator(`table[data-cols="${tbody}"] > thead > tr:first-child > th`).evaluateAll((ths) =>
    ths.filter((th) => getComputedStyle(th).display !== "none")
       .map((th) => (th.childNodes[0]?.textContent || "").trim()));

async function reopenCommandes(page: Page, n = 3) {
  await page.reload();
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await loaded(page);
  await seedCommandes(page, n);
  await expect(page.locator("#tbody-commande > tr").first()).toBeVisible();
}
const field = (page: Page, label: string) =>
  page.locator("#pdf-fields-available label").filter({ has: page.locator("span", { hasText: new RegExp(`^${label}$`) }) });
const DESKTOP_COLS = ["Statut", "N° Commande", "Date commande", "CLIENT", "Montant", "Lieu chargement", "Lieu livraison"]; // 7 à 1280 px

test("tableau Commandes : 7 colonnes prioritaires sur ordinateur, les autres restent dans le DOM", async ({ page }) => {
  await openCommandes(page);
  await expect.poll(() => shownHeaders(page)).toEqual(DESKTOP_COLS);
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("7/25"); // 24 champs + CLIENT (fusion), « Nom client » restant disponible seul
  // masquées à l'écran mais présentes (recherche, tri et exports les voient)
  expect(await page.locator("#tbody-commande > tr:first-child > td").count()).toBe(25);
  await expect(page.locator("#tbody-commande > tr:first-child > td", { hasText: "Ciment" })).toBeHidden();
  await page.fill("#search-commande", "ciment"); // la recherche porte aussi sur les colonnes masquées
  await expect(page.locator("#search-commande-count")).toContainText("3");
});

test("bouton « Colonnes » : choix mémorisé, retour aux colonnes par défaut", async ({ page }) => {
  await openCommandes(page);
  await page.click("#tab-commande .col-tools__btn");
  await expect(page.locator("#col-popover")).toBeVisible();
  await expect(page.locator("#col-popover input[data-col-id]")).toHaveCount(25);

  const row = (label: string) => page.locator("#col-popover .col-popover__item", { hasText: label });
  await row("Marchandise").locator("input").check();
  await row("Montant").locator("input").uncheck();
  expect(await shownHeaders(page)).toEqual(
    ["Statut", "N° Commande", "Date commande", "CLIENT", "Lieu chargement", "Lieu livraison", "Marchandise"],
  );
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("7/25");
  await page.keyboard.press("Escape");
  await expect(page.locator("#col-popover")).toBeHidden();

  await reopenCommandes(page); // survit au rechargement de la page
  const after = await shownHeaders(page);
  expect(after).toContain("Marchandise");
  expect(after).not.toContain("Montant");

  await page.click("#tab-commande .col-tools__btn");
  await page.getByRole("button", { name: "Par défaut" }).click();
  expect(await shownHeaders(page)).toEqual(DESKTOP_COLS);
  await page.getByRole("button", { name: "Tout afficher" }).click();
  expect((await shownHeaders(page)).length).toBe(25);
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("25/25");
});

test("garde-fou : impossible de masquer toutes les colonnes", async ({ page }) => {
  await openCommandes(page);
  await page.click("#tab-commande .col-tools__btn");
  const boxes = page.locator("#col-popover input[data-col-id]");
  const n = await boxes.count();
  for (let i = 0; i < n; i++) {
    if (await boxes.nth(i).isChecked()) await boxes.nth(i).uncheck({ force: true }).catch(() => {});
  }
  expect((await shownHeaders(page)).length).toBe(1);
  await expect(page.locator('.app-toast--warning')).toContainText("au moins une colonne");
});

test("export CSV : cases à cocher, présélection = colonnes affichées", async ({ page }) => {
  await openCommandes(page);
  await exportAs(page, "#btn-commande-csv", "csv");
  await expect(page.locator("#modal-pdf-fields")).toBeVisible();
  await expect(page.locator("#modal-pdf-fields-title")).toContainText("CSV");
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(7);
  await expect(page.locator("#btn-pdf-fields-confirm")).toHaveText("Exporter en CSV");

  await page.getByRole("button", { name: "Tout cocher" }).click();
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(25);
  await page.getByRole("button", { name: "Aucune" }).click();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeDisabled();

  await field(page, "Montant").locator("input").check();
  await field(page, "Marchandise").locator("input").check(); // colonne masquée à l'écran : exportable
  await field(page, "Statut").locator("input").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/^commandes_aujourd-hui_\d{4}-\d{2}-\d{2}\.csv$/); // titre_période_date
  const csv = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(csv[0]).toBe("Montant;Marchandise;Statut"); // ordre = ordre de sélection
  expect(csv.length).toBe(4); // en-tête + 3 commandes
  expect(csv[1].split(";")[1]).toBe("Ciment");
});

test("export PDF : aucune limite de champs, « Tout cocher » disponible", async ({ page }) => {
  await openCommandes(page);
  await exportAs(page, "#btn-commande-pdf", "pdf");
  await expect(page.locator("#modal-pdf-fields-title")).toHaveText("Choisir les champs à exporter (PDF)");
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(7);
  await page.getByRole("button", { name: "Tout cocher" }).click(); // plus de maximum
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(25);
  await expect(page.locator("#pdf-fields-available input:disabled")).toHaveCount(0);
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeEnabled();

  await page.getByRole("button", { name: "Aucune" }).click();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeDisabled(); // 0 champ
  await field(page, "Statut").locator("input").check();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeEnabled(); // 1 champ suffit
  await page.getByRole("button", { name: "Tout cocher" }).click();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/.pdf$/); // 25 colonnes : paysage, police réduite
});

test("PDF / Word : police du tableau réduite au-delà de 8 colonnes", async ({ page }) => {
  await openApp(page);
  const sizes = await page.evaluate(() => [3, 8, 10, 15, 25].map((n) => (window as any).exportTableStyle(n, "landscape").fontSize));
  expect(sizes).toEqual([8, 8, 7, 6.5, 6]);
});

test("tablette : 6 colonnes prioritaires", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  await openCommandes(page);
  await expect.poll(() => shownHeaders(page)).toEqual(["Statut", "N° Commande", "Date commande", "CLIENT", "Montant", "Lieu chargement"]);
});

test("mobile : 4 colonnes en cartes, détail complet au toucher", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCommandes(page);
  await expect.poll(() => shownHeaders(page)).toEqual(["Statut", "N° Commande", "CLIENT", "Montant"]);

  const table = page.locator("table[data-cols='commande']");
  await expect(table).toHaveAttribute("data-cards", "1");
  const row = page.locator("#tbody-commande > tr").first();
  expect(await row.evaluate((e) => getComputedStyle(e).display)).toBe("grid");
  expect(await page.locator("table[data-cols='commande'] > thead").evaluate((e) => getComputedStyle(e).display)).toBe("none");
  // libellé affiché devant chaque valeur (hors 1re cellule = titre de la carte)
  expect(await row.locator("td").nth(1).evaluate((e) => getComputedStyle(e, "::before").content)).toBe('"N° Commande"');
  expect(await row.locator("td").nth(1).evaluate((e) => e.getBoundingClientRect().width)).toBeLessThan(390);
  // pas de défilement horizontal de la page
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await row.locator("td").nth(1).click();
  const drawer = page.locator("#row-drawer");
  await expect(drawer).toHaveClass(/offcanvas-bottom/);
  await expect(drawer).toBeVisible();
  await expect(drawer.locator("dt", { hasText: "Marchandise" })).toBeVisible(); // champ masqué dans la carte
  await expect(drawer.locator(".row-drawer__item", { hasText: "Marchandise" })).toContainText("Ciment");
  expect(await drawer.locator(".row-drawer__item").count()).toBe(25);
  await expect(page.locator("#row-drawer-title")).toHaveText("CMD-0001"); // la référence, pas le statut
  await expect(drawer.locator(".row-drawer__sep")).toHaveText("Autres informations");
  // carte mobile : la référence en tête
  expect(await row.locator("td[data-title]").textContent()).toBe("CMD-0001");
  await drawer.getByRole("button", { name: "Fermer" }).click();
  await expect(drawer).toBeHidden();
});

test("ordinateur : un clic sur une ligne ouvre le panneau de détail à droite", async ({ page }) => {
  await openCommandes(page);
  await page.locator("#tbody-commande > tr").nth(1).locator("td").nth(1).click();
  await expect(page.locator("#row-drawer")).toHaveClass(/offcanvas-end/);
  await expect(page.locator("#row-drawer")).toBeVisible();
  await expect(page.locator("#row-drawer")).toHaveClass(/show/);
  await expect(page.locator("#row-drawer")).not.toHaveClass(/showing/); // fin de l'animation
  await expect(page.locator("#row-drawer-title")).not.toHaveText("");
  await page.keyboard.press("Escape");
  await expect(page.locator("#row-drawer")).toBeHidden();
  // lignes à dépliage (Facturation…) : comportement existant préservé
  await page.evaluate(() => document.querySelector("#tbody-commande > tr")!.classList.add("row-clickable"));
  await page.locator("#tbody-commande > tr").first().locator("td").nth(1).click();
  await page.waitForTimeout(400);
  await expect(page.locator("#row-drawer")).toBeHidden();
});

test("densité compacte mémorisée", async ({ page }) => {
  await openCommandes(page);
  const pad = () => page.locator("#tbody-commande > tr:first-child > td:visible").first().evaluate((e) => getComputedStyle(e).paddingTop);
  const normal = await pad();
  await page.click("#tab-commande .col-tools__btn");
  await page.getByRole("button", { name: "Compact" }).click();
  await expect(page.locator("body")).toHaveClass(/density-compact/);
  expect(await pad()).toBe("5px");
  expect(await pad()).not.toBe(normal);
  await reopenCommandes(page);
  await expect(page.locator("body")).toHaveClass(/density-compact/);
});

test("lignes par page : 25 / 50 / 100, choix mémorisé", async ({ page }) => {
  await openCommandes(page, 60);
  await expect(page.locator("#tbody-commande > tr")).toHaveCount(60);
  const select = page.locator("#pagination-commande .stat-pagination__select");
  await expect(select).toBeVisible();
  await select.selectOption("25");
  await expect(page.locator("#tbody-commande > tr")).toHaveCount(25);
  await expect(page.locator("#pagination-commande")).toContainText("Page 1 / 3");
  await reopenCommandes(page, 60);
  await expect(page.locator("#tbody-commande > tr")).toHaveCount(25); // préférence conservée
});

test("Exploitation et Statistiques : mêmes réglages de colonnes", async ({ page }) => {
  await openApp(page);
  await page.click('.sidebar .nav-link[data-tab="exploitation"]');
  const veh = page.locator("#tab-exploitation .panel", { has: page.locator("#tbody-exploit-vehicules-mission") }).locator(".col-tools__btn");
  await expect(veh).toContainText("7/9"); // 9 colonnes -> Catégorie et Assistant (les moins utiles) masquées
  expect(await shownHeaders(page, "exploit-vehicules-mission")).not.toContain("Catégorie");
  expect(await shownHeaders(page, "exploit-vehicules-mission")).toContain("Immatriculation");

  await page.click('.sidebar .nav-link[data-tab="statistiques"]');
  const stat = page.locator("#tab-statistiques .panel", { has: page.locator("#tbody-stat-util-vehicules") }).locator(".col-tools__btn");
  await expect(stat).toContainText("6/6");
  await expect(page.locator("#tab-statistiques .col-tools__btn:visible").first()).toBeVisible();

  // sur mobile : 4 colonnes, les 2 moins utiles (Immatriculation, Identifiant) passent derrière « Colonnes »
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await loaded(page);
  expect(await shownHeaders(page, "stat-util-vehicules")).toEqual(["Rang", "Véhicule", "Nombre de voyages", "% d'utilisation"]);
});

// ───────── Carte supprimée, bloc QHSE devenu l'onglet « Alertes et Incidents » ─────────

/** Données d'alertes réalistes (mêmes champs/statuts que ceux lus par les règles métier). */
async function seedAlertData(page: Page, extra: Record<string, unknown> = {}) {
  await page.evaluate((extraData) => {
    const H = 3600000, D = 86400000, now = Date.now();
    const iso = (ms: number) => new Date(now - ms).toISOString();
    Store.data.voyages_temps_reel = [
      { numero_voyage: "V-100", statut: "ENREGISTRE", date_depart_effectif: iso(100 * H), vehicule_immatriculation: "LT-100-AA", chauffeur_nom: "Paul" }, // critique
      { numero_voyage: "V-050", statut: "ENREGISTRE", date_depart_effectif: iso(50 * H), vehicule_immatriculation: "LT-050-AA", chauffeur_nom: "Marie" }, // avertissement
      { numero_voyage: "V-010", statut: "ENREGISTRE", date_depart_effectif: iso(10 * H) }, // normal
      { numero_voyage: "V-ANN", statut: "ANNULEE", date_depart_effectif: iso(300 * H) }, // annulé : ignoré
      { numero_voyage: "V-FIN", statut: "TERMINE", date_depart_effectif: iso(300 * H), date_retour_effectif: iso(290 * H) }, // terminé : ignoré
    ];
    // Factures du Monitor (lignes de factures-metrics.js).
    const day = (ms: number) => iso(ms).slice(0, 10);
    const fac = (reference: string, client: string, _etat: string, emission: number, echeance: number, reste: number) => ({
      reference, client, _etat, date_emission: day(emission), date_echeance: day(echeance), reste, echue: _etat !== "payee" && _etat !== "rejetee" && echeance > 0,
    });
    Store.data.factures_global = [
      fac("F-1", "ACME", "rejetee", 2 * D, -28 * D, 0), // critique
      fac("F-2", "BETA", "non_payee", 35 * D, 5 * D, 1000), // échue depuis 5 j : avertissement
      fac("F-3", "GAMMA", "partielle", 95 * D, 65 * D, 500), // échue depuis 65 j : critique
      fac("F-4", "DELTA", "non_payee", 5 * D, -25 * D, 1000), // pas encore échue
      fac("F-5", "EPSILON", "payee", 90 * D, 60 * D, 0), // payée
    ];
    Store.data.commandes = [
      { numero_commande: "C-1", statut: "REJETEE", client_nom: "ACME", date_commande: iso(D) },
      { numero_commande: "C-2", statut: "A_CORRIGER", client_nom: "BETA", date_commande: iso(D) },
      { numero_commande: "C-3", statut: "VALIDE", client_nom: "GAMMA", date_commande: iso(D) },
    ];
    Store.data.caisse = [
      { numero_operation: "OP-1", statut: "VALIDEE", type: "Paiement", dateOperation: iso(3 * D) }, // avertissement
      { numero_operation: "OP-2", statut: "VALIDEE", type: "Paiement", dateOperation: iso(6 * D) }, // critique
      { numero_operation: "OP-3", statut: "EXECUTEE", type: "Paiement", dateOperation: iso(9 * D) }, // exécutée
      { numero_operation: "OP-4", statut: "REJETEE", type: "Versement", dateOperation: iso(D) }, // avertissement
    ];
    Store.data.guerite = [
      { numero: "G-1", decision_sortie: "REFUSEE", vehicule_immatriculation: "LT-100-AA", motif: "Documents", date_sortie: iso(H) },
      { numero: "G-2", decision_sortie: "AUTORISEE", date_sortie: iso(H) },
    ];
    Object.assign(Store.data, extraData);
    recomputeAlerts();
  }, extra);
}
const alertRows = (page: Page) => page.locator("#tbody-alertes > tr.alert-row");

test("carte et bloc QHSE supprimés du tableau de bord ; Leaflet n'est plus chargé", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await openApp(page);
  expect(await page.locator("#fleet-map, .map-panel, .hse-panel, #alert-list, #incident-list").count()).toBe(0);
  await expect(page.getByText("Localisation de la flotte")).toHaveCount(0);
  await expect(page.getByText("QHSE", { exact: true })).toHaveCount(0);
  expect(requests.filter((u) => /leaflet|openstreetmap|tile\./i.test(u))).toEqual([]);
  expect(await page.evaluate(() => typeof (window as any).L)).toBe("undefined");
  await expect(page.locator("#activity-timeline").locator("xpath=ancestor::div[contains(@class,'col-12')]")).toHaveCount(1); // pleine largeur
});

test("« Alertes et Incidents » : dans Supervision, après Exploitation", async ({ page }) => {
  await openApp(page);
  const section = page.locator(".sidebar__section", { has: page.locator('[data-tab="exploitation"]') });
  const links = await section.locator(".nav-link span:first-of-type").allTextContents();
  expect(links.slice(-2)).toEqual(["Exploitation", "Alertes et Incidents"]);
  await page.click('.sidebar .nav-link[data-tab="alertes"]');
  await expect(page.locator("#tab-alertes")).toBeVisible();
  expect(page.url()).toContain("tab=alertes");
  await expect(page.locator("#tab-alertes h1")).toHaveText("Alertes et Incidents");
  expect(await page.title()).toContain("Alertes et Incidents");
  await expect(page.locator(".nav-link[data-tab='alertes']")).toHaveAttribute("aria-current", "page");
  // sans alerte : état vide rassurant, pas de pastille
  await expect(page.locator("#tbody-alertes")).toContainText("tout est en ordre");
  await expect(page.locator("#alerts-nav-badge")).toBeHidden();
});

test("alertes calculées : gravités, tri, compteurs et pastille du menu", async ({ page }) => {
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));

  await expect(page.locator("#alertes-kpi-danger")).toHaveText("4");
  await expect(page.locator("#alertes-kpi-warning")).toHaveText("7");
  await expect(page.locator("#alertes-kpi-total")).toHaveText("11");
  await expect(alertRows(page)).toHaveCount(11);

  // critiques d'abord, la plus ancienne en tête
  const sev = await alertRows(page).locator(".sev-pill").allTextContents();
  expect(sev.slice(0, 4).every((t) => t.includes("Critique"))).toBe(true);
  expect(sev.slice(4).every((t) => t.includes("Avertissement"))).toBe(true);
  await expect(alertRows(page).first()).toContainText("F-3"); // facture échue depuis 65 j
  await expect(alertRows(page).first()).toContainText("Facture échue non payée depuis 65 j");

  // règles : annulé / terminé / trop récent / payé / exécuté / autorisé -> pas d'alerte
  const text = await page.locator("#tbody-alertes").textContent();
  for (const ignored of ["V-010", "V-ANN", "V-FIN", "F-4", "F-5", "OP-3", "C-3", "G-2"]) expect(text).not.toContain(ignored);
  for (const expected of ["V-100", "V-050", "F-1", "F-2", "C-1", "C-2", "OP-1", "OP-2", "OP-4", "G-1"]) expect(text).toContain(expected);

  const badge = page.locator("#alerts-nav-badge");
  await expect(badge).toHaveText("11");
  await expect(badge).toHaveClass(/nav-badge--danger/);
});

test("seuils : limites exactes (48 h / 96 h)", async ({ page }) => {
  await openApp(page);
  const res = await page.evaluate(() => {
    const H = 3600000, now = Date.now();
    const voy = (n: string, h: number) => ({ numero_voyage: n, statut: "ENREGISTRE", date_depart_effectif: new Date(now - h * H).toISOString() });
    Store.data.voyages_temps_reel = [voy("A", 47), voy("B", 49), voy("C", 95), voy("D", 97)];
    Store.data.factures_global = []; Store.data.commandes = []; Store.data.caisse = []; Store.data.guerite = [];
    return computeAlerts(now).map((a: any) => `${a.ref}:${a.severity}`).sort();
  });
  expect(res).toEqual(["B:warning", "C:warning", "D:danger"]); // 47 h : rien ; 49 h et 95 h : avertissement ; 97 h : critique
});

test("données inattendues : une règle en échec n'empêche pas les autres", async ({ page }) => {
  await openApp(page);
  const n = await page.evaluate(() => {
    Store.data.factures_global = [null, 5, { reference: "X", _etat: "rejetee" }];
    Store.data.commandes = [undefined];
    Store.data.caisse = "pas un tableau";
    Store.data.voyages_temps_reel = [{ numero_voyage: "Z", statut: "ENREGISTRE", date_depart_effectif: new Date(Date.now() - 200 * 3600000).toISOString() }];
    return computeAlerts().map((a: any) => a.ref).sort();
  });
  expect(n).toContain("Z"); // la règle des voyages fonctionne malgré les données invalides ailleurs
});

test("filtres : gravité, type, recherche", async ({ page }) => {
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));

  await page.click('[data-alert-sev="danger"]');
  await expect(alertRows(page)).toHaveCount(4);
  await expect(page.locator('[data-alert-sev="all"] .alert-chip__n')).toHaveText("11");
  await page.selectOption("#alertes-type", "facturation");
  await expect(alertRows(page)).toHaveCount(2); // F-1 et F-3
  await page.click('[data-alert-sev="all"]');
  await expect(alertRows(page)).toHaveCount(3); // + F-2 (avertissement)
  await page.selectOption("#alertes-type", "all");
  await page.fill("#search-alertes", "op-");
  await expect(alertRows(page)).toHaveCount(3);
  await expect(page.locator("#search-alertes-count")).toHaveText("3 alertes");
  await page.fill("#search-alertes", "zzz-inexistant");
  await expect(page.locator("#tbody-alertes")).toContainText("Aucune alerte ne correspond");
});

test("plus de marquage « vue / non vue » sur les alertes", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("jtm:alerts:seen:v2", JSON.stringify({ x: Date.now() })));
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await expect(alertRows(page)).toHaveCount(11);
  expect(await page.locator("[data-alert-seen], #alertes-show-seen, #alertes-mark-all, #alertes-kpi-seen, .alert-filters__seen").count()).toBe(0);
  await expect(page.getByText("Déjà vues")).toHaveCount(0);
  await expect(page.getByText("marquer comme vu", { exact: false })).toHaveCount(0);
  await expect(page.locator("tr.alert-row.is-seen")).toHaveCount(0);
  // anciennes données locales effacées ; la pastille compte toutes les alertes
  expect(await page.evaluate(() => localStorage.getItem("jtm:alerts:seen:v2"))).toBeNull();
  await expect(page.locator("#alerts-nav-badge")).toHaveText("11");
});

test("alertes paginées comme les autres tableaux (25 / 50 / 100)", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const now = Date.now();
    Store.data.voyages_temps_reel = Array.from({ length: 60 }, (_, i) => ({
      numero_voyage: `V-${String(i).padStart(3, "0")}`, statut: "ENREGISTRE",
      date_depart_effectif: new Date(now - (100 + i) * 3600000).toISOString(),
    }));
    Store.data.factures_global = []; Store.data.commandes = []; Store.data.caisse = []; Store.data.guerite = [];
    recomputeAlerts();
  });
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await expect(alertRows(page)).toHaveCount(25); // 25 par défaut
  await expect(page.locator("#pagination-alertes")).toContainText("60 résultats");
  await expect(page.locator("#pagination-alertes")).toContainText("Page 1 / 3");
  await page.click('#pagination-alertes [data-page="next"]');
  await expect(page.locator("#pagination-alertes")).toContainText("Page 2 / 3");
  await expect(alertRows(page)).toHaveCount(25);
  await page.click('#pagination-alertes [data-page="next"]');
  await expect(alertRows(page)).toHaveCount(10);
  await expect(page.locator('#pagination-alertes [data-page="next"]')).toBeDisabled();

  await page.selectOption("#pagination-alertes .stat-pagination__select", "50"); // même choix que les autres tableaux
  await expect(alertRows(page)).toHaveCount(50);
  await expect(page.locator("#pagination-alertes")).toContainText("Page 1 / 2");
  await page.fill("#search-alertes", "V-00"); // un filtre ramène à la page 1
  await expect(alertRows(page)).toHaveCount(10);
  await expect(page.locator("#search-alertes-count")).toHaveText("10 alertes");
});

test("alertes : l'export reprend toutes les alertes filtrées, ou la page affichée au choix", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const now = Date.now();
    Store.data.voyages_temps_reel = Array.from({ length: 60 }, (_, i) => ({
      numero_voyage: `V-${String(i).padStart(3, "0")}`, statut: "ENREGISTRE",
      date_depart_effectif: new Date(now - (100 + i) * 3600000).toISOString(),
    }));
    Store.data.factures_global = []; Store.data.commandes = []; Store.data.caisse = []; Store.data.guerite = [];
    recomputeAlerts();
  });
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await exportAs(page, "#btn-alertes-csv", "csv");
  await expect(page.locator("#pdf-fields-scope")).toBeVisible();
  await expect(page.locator("#pdf-fields-scope")).toContainText("Toutes les lignes (60)");
  await expect(page.locator("#pdf-fields-scope")).toContainText("Page affichée (25)");
  let [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  let csv = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(csv.length).toBe(61); // en-tête + 60 alertes (toutes les pages)
  expect(dl.suggestedFilename()).toMatch(/^alertes-et-incidents_\d{4}-\d{2}-\d{2}\.csv$/); // pas de période pour les alertes

  await exportAs(page, "#btn-alertes-csv", "csv");
  await page.locator("#pdf-fields-scope input[value='page']").check();
  [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  csv = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(csv.length).toBe(26); // en-tête + 25 alertes de la page affichée
});

test("« Ouvrir » : renvoie vers l'élément concerné, déjà filtré", async ({ page }) => {
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await page.fill("#search-alertes", "V-100");
  await alertRows(page).first().locator("[data-alert-open]").click();
  await expect(page.locator("#tab-voyage")).toBeVisible();
  await expect(page.locator("#search-voyage")).toHaveValue("V-100");
  expect(page.url()).toContain("tab=voyage");
});

test("alertes : export CSV à cases à cocher, sans la colonne Actions", async ({ page }) => {
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await exportAs(page, "#btn-alertes-csv", "csv");
  await expect(page.locator("#modal-pdf-fields-title")).toContainText("CSV");
  const labels = await page.locator("#pdf-fields-available label span").allTextContents();
  expect(labels.map((l) => l.trim())).toEqual(["Gravité", "Type", "Alerte", "Référence", "Détail", "Depuis"]); // pas d'« Actions »
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(6);
  await page.getByRole("button", { name: "Aucune" }).click();
  await field(page, "Référence").locator("input").check();
  await field(page, "Gravité").locator("input").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  const csv = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(csv[0]).toBe("Référence;Gravité");
  expect(csv.length).toBe(12); // en-tête + 11 alertes
  expect(csv[1]).toBe("F-3;Critique");
});

test("mobile : alertes en cartes, détail complet au toucher", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await seedAlertData(page);
  await page.evaluate(() => (window as any).switchTab("alertes"));
  await expect(page.locator("table[data-cols='alertes']")).toHaveAttribute("data-cards", "1");
  const row = alertRows(page).first();
  expect(await row.evaluate((e) => getComputedStyle(e).display)).toBe("grid");
  await row.locator("td").nth(2).click();
  const drawer = page.locator("#row-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator("dt", { hasText: "Détail" })).toBeVisible(); // colonne masquée dans la carte
  expect(await drawer.locator("dt", { hasText: "Actions" }).count()).toBe(0);
});

// ───────── Mode sombre, fil d'ariane, séparateurs, exports de la vue, sous-tableaux, fiche ─────────

const lum = (rgb: string) => {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) || ["0", "0", "0"]).slice(0, 3).map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b;
};

/** Lignes valides (reference + montants) pour les 3 tableaux à sous-tableau. */
async function seedDetailData(page: Page) {
  await page.evaluate(() => {
    const H = 3600000, now = Date.now(), iso = (ms: number) => new Date(now - ms).toISOString();
    Store.data.caisse = [{ reference: "OP-9", numero_operation: "OP-9", statut: "EXECUTEE", type: "Décaissement", montant: 250000, dateOperation: iso(H),
      infos_motifs: [{ designation: "Carburant", montant: 150000 }, { designation: "Péage", montant: 100000 }] }];
    Store.data.guerite = [{ reference: "G-9", numero: "G-9", statut: "SORTIE", vehicule_immatriculation: "LT-1", date_sortie: iso(H), decision_sortie: "AUTORISEE",
      materiel: { vehicule: [{ nom: "Extincteur", sortie: "Oui", quantite_sortie: 1, entree: "Oui", quantite_entree: 1 }], arrimage: [{ nom: "Sangles", sortie: "Oui", quantite_sortie: 4, entree: "Non", quantite_entree: 0 }] } }];
    Store.data.voyages_periode = Store.data.voyages_temps_reel = [{ reference: "V-900", numero_voyage: "V-900", montant_voyage: 4500000, statut: "VALIDE", date_depart_effectif: iso(H), vehicule_immatriculation: "LT-1", chauffeur_nom: "Paul", client_nom: "ACME",
      evenements: [
        { code: "EV1", nom: "Chargement", description: "Chargement du camion", date: iso(H), lieu: "Douala", Actions: [{ code: "ACT1", nom: "Pesée", description: "Pesée à vide" }] },
        { code: "EV2", nom: "Livraison", description: "Livraison client", date: iso(H / 2), lieu: "Yaoundé", Actions: [] } ] }];
    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  });
  await page.waitForTimeout(800);
}
const drawer = (page: Page) => page.locator("#row-drawer");
async function openRowDetail(page: Page, tab: string, tbody: string, rowIdx = 0) {
  await page.evaluate((t) => (window as any).switchTab(t), tab);
  const row = page.locator(`#${tbody} > tr[data-row-idx="${rowIdx}"]`);
  await expect(row).toBeVisible();
  await row.locator("td").nth(1).click();
  await expect(drawer(page)).toHaveClass(/show/);
  await expect(drawer(page)).not.toHaveClass(/showing/);
}
/** Menu « Exporter » du tableau qui contient le bouton d'origine `source` (masqué) : choisit un format. */
async function exportAs(page: Page, source: string, format: "csv" | "xlsx" | "pdf" | "docx") {
  const menu = page.locator(".export-menu", { has: page.locator(source) });
  await menu.locator(".export-menu__toggle").click();
  await menu.locator(`[data-export-format="${format}"]`).click();
}
/** Menu « Exporter » du panneau de détail (fiche). */
async function ficheExport(page: Page, format: "csv" | "xlsx" | "pdf" | "docx") {
  await drawer(page).locator(".export-menu__toggle").click();
  await drawer(page).locator(`[data-export-format="${format}"]`).click();
}
async function readCsvDownload(page: Page, trigger: () => Promise<unknown>) {
  const [dl] = await Promise.all([page.waitForEvent("download"), trigger()]);
  const lines = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  return { dl, lines };
}

test("panneau de détail lisible en mode sombre", async ({ page }) => {
  await openCommandes(page);
  await page.evaluate(() => document.documentElement.classList.add("dark-mode"));
  await page.locator("#tbody-commande > tr").nth(1).locator("td").nth(1).click();
  await expect(drawer(page)).toHaveClass(/show/);
  await expect(drawer(page)).not.toHaveClass(/showing/);
  const c = await drawer(page).evaluate((el) => ({
    bg: getComputedStyle(el).backgroundColor,
    title: getComputedStyle(el.querySelector("#row-drawer-title")!).color,
    value: getComputedStyle(el.querySelector(".row-drawer__item dd")!).color,
    close: getComputedStyle(el.querySelector(".btn-close")!).filter,
  }));
  expect(lum(c.bg)).toBeLessThan(80); // fond sombre (avant : blanc)
  expect(lum(c.title)).toBeGreaterThan(170); // titre clair, lisible
  expect(lum(c.value)).toBeGreaterThan(170);
  expect(c.close).toContain("invert");
  // et en mode clair : inchangé
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await page.evaluate(() => document.documentElement.classList.remove("dark-mode"));
  await page.locator("#tbody-commande > tr").nth(1).locator("td").nth(1).click();
  await expect(drawer(page)).toHaveClass(/show/);
  expect(lum(await drawer(page).evaluate((el) => getComputedStyle(el).backgroundColor))).toBeGreaterThan(200);
});

test("fil d'ariane supprimé de la barre du haut", async ({ page }) => {
  await openApp(page);
  expect(await page.locator(".breadcrumb-trail, #breadcrumb-current").count()).toBe(0);
  await expect(page.locator(".topbar").getByText("JTrucks Monitor", { exact: true })).toHaveCount(0);
  await page.click('.sidebar .nav-link[data-tab="statistiques"]');
  await expect(page.locator("#tab-statistiques")).toBeVisible(); // la navigation fonctionne toujours
  await expect(page.locator("#sidebar-toggle")).toBeVisible();
  await expect(page.locator("#tab-statistiques h1")).toBeVisible(); // le titre de la page reste affiché
});

test("séparateurs de milliers : compteurs, colonnes de Carburation, graphiques", async ({ page }) => {
  await openCommandes(page, 1200);
  await expect(page.locator("#search-commande-count")).toHaveText("1 200 résultats");
  await expect(page.locator("#pagination-commande")).toContainText("1 200 résultats");
  expect(await page.evaluate(() => (window as any).Chart.defaults.locale)).toBe("fr-FR"); // axes et infobulles en français

  await page.evaluate(() => {
    const now = Date.now();
    Store.data.carburation = Array.from({ length: 30 }, (_, i) => ({ statut: "VALIDE", name: `CARB-${i}`, carburation: 15000 + i, volume: 15000 + i, quantite: 15000 + i, demande_date: new Date(now - i * 60000).toISOString() }));
    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  });
  await page.evaluate(() => (window as any).switchTab("carburation"));
  const cells = await page.locator("#tbody-carburation > tr:first-child > td.cell-num").allTextContents();
  expect(cells.length).toBeGreaterThan(0);
  for (const c of cells) expect(c.trim()).toMatch(/^15\s?[\u202f\u00a0 ]?000$|^15[\u202f\u00a0 ]000$/); // « 15 000 », jamais « 15000 »
});

test("audit : aucun nombre de 4 chiffres ou plus sans séparateur dans l'interface", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  await page.evaluate(() => {
    const now = Date.now(), D = 86400000, iso = (ms: number) => new Date(now - ms).toISOString();
    const many = (n: number, f: (i: number) => any) => Array.from({ length: n }, (_, i) => f(i));
    Store.data.commandes = many(1100, (i) => ({ reference: `C-${i}`, statut: "VALIDE", numero_commande: `CMD-${i}`, client_nom: `Client ${i % 7}`, montant: 1250000 + i * 1000, date_commande: iso(i % 2 ? 0 : 60000) }));
    Store.data.caisse = many(1200, (i) => ({ reference: `OP-${i}`, statut: "EXECUTEE", type: "Encaissement", montant: 3200000 + i, dateOperation: iso(60000) }));
    Store.data.carburation = many(1200, (i) => ({ statut: "VALIDE", name: `CARB-${i}`, carburation: 15000 + i, quantite: 15000 + i, demande_date: iso(60000) }));
    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  });
  await page.waitForTimeout(1200);
  const offenders: string[] = [];
  for (const tab of ["dashboard", "statistiques", "rapports", "exploitation", "alertes", "commande", "voyage", "caisse", "carburation", "guerite", "facturation", "administration"]) {
    await page.evaluate((t) => (window as any).switchTab(t), tab);
    const hits = await page.evaluate(() => {
      const out: string[] = [];
      const w = document.createTreeWalker(document.querySelector(".tab-panel:not([hidden])")!, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = w.nextNode())) {
        const txt = (n.textContent || "").replace(/\s+/g, " ");
        (txt.match(/(?<![\d\-\/:.,])\d{4,}(?![\d\-\/:])/g) || []).forEach((x) => { if (!/^(19|20)\d\d$/.test(x)) out.push(`${x} « ${txt.trim().slice(0, 50)} »`); });
      }
      return Array.from(new Set(out)).slice(0, 5);
    });
    hits.forEach((h) => offenders.push(`${tab}: ${h}`));
  }
  expect(offenders).toEqual([]);
});

test("export : la vue affichée (recherche + tri), CSV à nombres bruts, nom avec la période", async ({ page }) => {
  await openCommandes(page, 130);
  await page.fill("#search-commande", "Client 1");
  await page.locator("#thead-commande th", { hasText: "Montant" }).first().click();
  await page.locator("#thead-commande th", { hasText: "Montant" }).first().click(); // décroissant
  await expect(page.locator("#search-commande-count")).toHaveText("42 résultats");
  const domRefs = await page.locator("#tbody-commande > tr > td:nth-child(2)").allTextContents();

  await exportAs(page, "#btn-commande-csv", "csv");
  await page.getByRole("button", { name: "Aucune" }).click();
  await field(page, "N° Commande").locator("input").check();
  await field(page, "Montant").locator("input").check();
  await field(page, "Contact client").locator("input").check();
  const { dl, lines } = await readCsvDownload(page, () => page.click("#btn-pdf-fields-confirm"));
  expect(dl.suggestedFilename()).toMatch(/^commandes_aujourd-hui_\d{4}-\d{2}-\d{2}\.csv$/);
  expect(lines[0]).toBe("N° Commande;Montant;Contact client");
  expect(lines.length - 1).toBe(42);
  expect(lines.slice(1).map((l) => l.split(";")[0])).toEqual(domRefs.map((t) => t.trim())); // même lignes, même ordre que l'écran
  expect(lines[1]).toBe("CMD-0130;1250129;690000000"); // nombre brut (Excel peut le sommer), téléphone intact
  for (const l of lines.slice(1)) expect(l.split(";")[1]).toMatch(/^\d+$/);
});

test("export : « page affichée » ou toutes les lignes, PDF avec le nombre de lignes", async ({ page }) => {
  await openCommandes(page, 130);
  await page.selectOption("#pagination-commande .stat-pagination__select", "25");
  await expect(page.locator("#tbody-commande > tr")).toHaveCount(25);
  await page.click('#pagination-commande [data-page="next"]'); // page 2
  const domPage2 = (await page.locator("#tbody-commande > tr > td:nth-child(2)").allTextContents()).map((t) => t.trim());

  await exportAs(page, "#btn-commande-csv", "csv");
  await expect(page.locator("#pdf-fields-scope")).toContainText("Toutes les lignes (130)");
  await expect(page.locator("#pdf-fields-scope")).toContainText("Page affichée (25)");
  await page.locator("#pdf-fields-scope input[value='page']").check();
  await page.getByRole("button", { name: "Aucune" }).click();
  await field(page, "N° Commande").locator("input").check();
  const { lines } = await readCsvDownload(page, () => page.click("#btn-pdf-fields-confirm"));
  expect(lines.slice(1)).toEqual(domPage2); // exactement la page 2 affichée

  await exportAs(page, "#btn-commande-pdf", "pdf"); // le choix redevient « toutes les lignes » à chaque ouverture
  await expect(page.locator("#pdf-fields-scope input[value='all']")).toBeChecked();
  await page.locator("#pdf-fields-scope input[value='page']").check();
  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.click("#btn-pdf-fields-confirm")]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
});

test("sous-tableaux : même panneau de détail pour Caisse, Guérite et Voyage", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);

  // Caisse : motifs (le titre « MOTIFS » du sous-tableau n'est pas répété)
  await openRowDetail(page, "caisse", "tbody-caisse");
  await expect(drawer(page).locator(".row-drawer__section-name")).toHaveText("Motifs");
  await expect(drawer(page).locator(".row-drawer__count")).toHaveText("2");
  await expect(drawer(page).locator(".detail-title")).toHaveCount(0);
  await expect(drawer(page).locator(".row-drawer__section")).toContainText("Carburant");
  await page.keyboard.press("Escape"); await expect(drawer(page)).toBeHidden();

  // Guérite : matériel
  await openRowDetail(page, "guerite", "tbody-guerite");
  await expect(drawer(page).locator(".row-drawer__section-name")).toHaveText("Matériels du mouvement");
  await expect(drawer(page).locator(".row-drawer__section")).toContainText("Extincteur");
  await page.keyboard.press("Escape"); await expect(drawer(page)).toBeHidden();

  // Voyage : événements, puis actions (3e niveau) en dépliant l'événement
  await openRowDetail(page, "voyage", "tbody-voyage");
  await expect(drawer(page).locator(".row-drawer__section-name")).toHaveText("Événements");
  await expect(drawer(page).locator(".row-drawer__count")).toHaveText("2");
  const ev = drawer(page).locator("tr.row-clickable").first();
  await ev.locator("td").first().click();
  await expect(drawer(page).locator("tr.row-detail.is-open")).toContainText("Pesée");
});

test("sous-tableaux : plus de dépliement sous la ligne, détail construit à l'ouverture", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  for (const [tab, tbody] of [["caisse", "tbody-caisse"], ["guerite", "tbody-guerite"], ["voyage", "tbody-voyage"]] as const) {
    await page.evaluate((t) => (window as any).switchTab(t), tab);
    const rows = await page.locator(`#${tbody} > tr[data-row-idx]`).count();
    expect(rows, tbody).toBeGreaterThan(0);
    expect(await page.locator(`#${tbody} > tr.row-clickable, #${tbody} > tr.row-detail`).count(), tbody).toBe(0); // ancien mode supprimé
    expect(await page.locator(`#${tbody} table`).count(), tbody).toBe(0); // aucun sous-tableau caché dans la page
    expect(await page.locator(`#${tbody} > tr[data-has-detail]`).count(), tbody).toBe(rows);
    // repère visuel sur ordinateur
    const hint = await page.locator(`#${tbody} > tr[data-has-detail] > td[data-first]`).first().evaluate((td) => getComputedStyle(td, "::before").content);
    expect(hint, tbody).not.toMatch(/^(none|normal)$/);
  }
  // un tableau sans sous-tableau (Commande) n'a pas ce repère
  await page.evaluate(() => (window as any).switchTab("commande"));
  await seedCommandes(page, 3);
  await expect(page.locator("#tbody-commande > tr").first()).toBeVisible();
  expect(await page.locator("#tbody-commande > tr[data-has-detail]").count()).toBe(0);
});

test("sous-tableaux sur mobile : cartes dans la feuille du bas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await seedDetailData(page);
  await openRowDetail(page, "caisse", "tbody-caisse");
  await expect(drawer(page)).toHaveClass(/offcanvas-bottom/);
  const table = drawer(page).locator(".row-drawer__section table").first();
  await expect(table).toHaveAttribute("data-cards", "1");
  const row = table.locator("tbody > tr").first();
  expect(await row.evaluate((e) => getComputedStyle(e).display)).toBe("grid");
  expect(await row.locator("td").first().evaluate((e) => getComputedStyle(e, "::before").content)).toMatch(/\w+/); // libellé de la colonne
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("fiche : export CSV d'une ligne et de ses détails (valeurs brutes)", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  await openRowDetail(page, "caisse", "tbody-caisse");
  const { dl, lines } = await readCsvDownload(page, () => ficheExport(page, "csv"));
  expect(dl.suggestedFilename()).toMatch(/^fiche-op-9_\d{4}-\d{2}-\d{2}\.csv$/);
  expect(lines[0]).toBe("Fiche;OP-9");
  expect(lines[2]).toBe("Champ;Valeur");
  const i = lines.indexOf("Motifs");
  expect(i).toBeGreaterThan(6); // titre, ligne vide, en-tête, puis les champs de l'opération, puis la section
  expect(lines.slice(3, i - 1).some((l) => l.includes("Décaissement"))).toBe(true); // champs de l'opération
  expect(lines.slice(3, i - 1).every((l) => l.split(";").length === 2)).toBe(true); // « Champ;Valeur »
  expect(lines[i + 1]).toMatch(/Désignation/);
  const row = lines.find((l) => l.includes("Carburant"))!;
  expect(row).toContain("150000"); // montant brut, sans séparateur ni unité
  expect(row).not.toMatch(/FCFA|\u202f/);
  expect(lines.some((l) => l.includes("Péage") && l.includes("100000"))).toBe(true);
});

test("fiche : sous-niveaux (actions d'un événement) et PDF", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  await openRowDetail(page, "voyage", "tbody-voyage");
  const { lines } = await readCsvDownload(page, () => ficheExport(page, "csv"));
  expect(lines[0]).toBe("Fiche;V-900");
  expect(lines).toContain("Événements");
  expect(lines.some((l) => l.includes("EV1") && l.includes("Chargement"))).toBe(true);
  expect(lines.some((l) => l.startsWith("Événements › EV1"))).toBe(true); // actions rattachées à leur événement
  expect(lines.some((l) => l.includes("ACT1") && l.includes("Pesée"))).toBe(true);

  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), ficheExport(page, "pdf")]);
  expect(pdf.suggestedFilename()).toMatch(/^fiche-v-900_\d{4}-\d{2}-\d{2}\.pdf$/);
  expect((await fs.stat((await pdf.path())!)).size).toBeGreaterThan(2000);
});

test("fiche : une ligne sans sous-tableau (Commande) s'exporte aussi", async ({ page }) => {
  await openCommandes(page);
  await page.locator("#tbody-commande > tr").nth(1).locator("td").nth(1).click();
  await expect(drawer(page)).toHaveClass(/show/);
  const { lines } = await readCsvDownload(page, () => ficheExport(page, "csv"));
  expect(lines[0]).toBe("Fiche;CMD-0002");
  expect(lines).toContain("Montant;1250001");
  expect(lines).toContain("Marchandise;Ciment"); // champs affichés ET masqués dans le tableau
  expect(lines.some((l) => l === "")).toBe(true);
  expect(lines.length).toBe(3 + 25); // titre, ligne vide, en-tête + 25 champs (dont CLIENT et Nom client)
});

// ───────── Pages supprimées (landing, contact) : toute autre adresse = 404 ─────────

test("landing, contact et anciennes adresses répondent 404 (vraie erreur HTTP)", async ({ request }) => {
  const gone = [
    "/landing-page", "/contact", "/landing-page.html", "/contact.html", "/login.html", "/index.html",
    "/n-importe-quoi", "/a/b/c", "/login/extra", "/landing-page_assets/trucks.webp", "/landing-page_css/style.css",
  ];
  for (const path of gone) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(404);
    expect(r.headers()["content-type"], path).toContain("text/html");
    const html = await r.text();
    expect(html, path).toMatch(/Cette page n(&#x27;|')existe pas/); // visible dès le HTML, sans JavaScript
    expect(html, path).toContain('<html lang="fr"');
    expect(html, path).not.toContain("__next_error__"); // pas de coquille d'erreur Next
    expect(r.headers()["content-security-policy"], path).toBeTruthy(); // en-têtes de sécurité conservés
  }
  // la page de connexion et le tableau de bord existent toujours
  expect((await request.get("/login")).status()).toBe(200);
  expect((await request.get("/", { maxRedirects: 0 })).status()).toBe(307); // protégé : redirige vers /login
  // la route d'envoi du formulaire de contact n'existe plus
  expect([404, 405]).toContain((await request.post("/api/contact", { data: { email: "a@b.co" } })).status());
  // l'API reste en JSON
  const api = await request.get("/api/n-importe-quoi");
  expect(api.status()).toBe(404);
  expect(api.headers()["content-type"]).toContain("application/json");
});

test("404 : indexation interdite, titre explicite", async ({ page }) => {
  const resp = await page.goto("/contact");
  expect(resp!.status()).toBe(404);
  expect(await page.title()).toContain("Page introuvable");
  const robots = await page.locator('meta[name="robots"]').evaluateAll((els) => els.map((e) => e.getAttribute("content") || ""));
  expect(robots.length).toBeGreaterThan(0);
  expect(robots.every((r) => r.includes("noindex"))).toBe(true); // aucune balise ne permet l'indexation
  await expect(page.getByRole("heading", { name: "Cette page n'existe pas" })).toBeVisible();
});

test("404 sans connexion : le bouton ramène à la page de connexion", async ({ page }) => {
  await page.goto("/landing-page");
  const btn = page.getByRole("link", { name: "Retour à la connexion" });
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute("href", "/login");
  await expect(page.getByRole("link", { name: "Retour au tableau de bord" })).toHaveCount(0);
  await btn.click();
  await expect(page.locator("#login-form")).toBeVisible();
});

test("404 connecté : le bouton ramène au tableau de bord", async ({ page }) => {
  await openApp(page);
  await page.goto("/contact.html");
  const btn = page.getByRole("link", { name: "Retour au tableau de bord" });
  await expect(btn).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Retour à la connexion" })).toHaveCount(0);
  await btn.click();
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await expect(page.locator("#tab-dashboard")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");

  // après déconnexion, la même 404 propose de nouveau la connexion
  await page.evaluate(() => (window as any).logout());
  await page.waitForURL("**/login");
  await page.goto("/contact");
  await expect(page.getByRole("link", { name: "Retour à la connexion" })).toBeVisible();
});

test("404 : suit le mode sombre de l'application", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("jtm-dark-mode", "1"));
  await page.goto("/contact");
  await expect(page.locator("html")).toHaveClass(/dark-mode/);
  expect(lum(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor))).toBeLessThan(60);
  await page.evaluate(() => { localStorage.removeItem("jtm-dark-mode"); document.documentElement.classList.remove("dark-mode"); });
  expect(lum(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor))).toBeGreaterThan(200);
});

test("plus aucun lien vers la landing page ni le contact (connexion et tableau de bord)", async ({ page }) => {
  await page.goto("/login");
  expect(await page.locator('a[href*="contact"], a[href*="landing"]').count()).toBe(0);
  await login(page);
  await page.waitForURL("**/");
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  expect(await page.locator('a[href*="contact"], a[href*="landing"]').count()).toBe(0);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await page.reload();
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  expect(requests.filter((u) => /contact|landing/i.test(u))).toEqual([]);
});

// ───────── Période affichée sur mobile (dates courtes) ─────────

const PRESETS = ["Aujourd'hui", "Hier", "7 derniers jours", "30 derniers jours", "Cette semaine", "Ce mois", "Ce trimestre", "Ce semestre", "Cette année"];
const norm = (t: string) => t.replace(/[\u00a0\u202f]/g, " ").trim();

test("période : dates courtes (un jour, même mois, mois différents, autre année, plusieurs années)", async ({ page }) => {
  await openApp(page);
  const r = await page.evaluate((presets) => {
    const w = window as any, now = new Date(2026, 9, 29); // jeudi 29 octobre 2026
    const out: Record<string, string> = {};
    for (const l of presets) { w.setPeriodFromLabel(l); out[l] = w.getPeriodShortDates(now); }
    const custom = (a: string, b: string) => { w.setPeriodFromLabel("Personnalisé", a, b); return w.getPeriodShortDates(now); };
    out["perso même mois"] = custom("2026-10-01", "2026-10-20");
    out["perso un jour"] = custom("2026-10-05", "2026-10-05");
    out["perso mois différents"] = custom("2026-09-25", "2026-10-20");
    out["perso année passée"] = custom("2025-10-01", "2025-10-20");
    out["perso plusieurs années"] = custom("2025-12-30", "2026-01-05");
    w.setPeriodFromLabel("Aujourd'hui");
    return out;
  }, PRESETS);
  const n = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, norm(v)]));
  expect(n).toEqual({
    "Aujourd'hui": "29 oct.", "Hier": "28 oct.", "7 derniers jours": "23 – 29 oct.", "30 derniers jours": "30 sept. – 29 oct.",
    "Cette semaine": "26 oct. – 1 nov.", "Ce mois": "1 – 31 oct.", "Ce trimestre": "1 oct. – 31 déc.",
    "Ce semestre": "1 juil. – 31 déc.", "Cette année": "1 janv. – 31 déc.",
    "perso même mois": "1 – 20 oct.", "perso un jour": "5 oct.", "perso mois différents": "25 sept. – 20 oct.",
    "perso année passée": "1 – 20 oct. 2025", "perso plusieurs années": "30/12/25 – 05/01/26",
  });
});

test("période : « Ce trimestre » se termine à la fin du trimestre, quel que soit le mois courant", async ({ page }) => {
  await openApp(page);
  const r = await page.evaluate(() => {
    const w = window as any;
    w.setPeriodFromLabel("Ce trimestre");
    const at = (y: number, m: number, d: number) => { const n = new Date(y, m, d); return { label: w.getPeriodDisplayLabel(n), short: w.getPeriodShortDates(n) }; };
    const out = { janv: at(2026, 0, 15), fevr: at(2026, 1, 10), mars: at(2026, 2, 31), avril: at(2026, 3, 1), mai: at(2026, 4, 20), nov: at(2026, 10, 15), dec: at(2026, 11, 31) };
    w.setPeriodFromLabel("Aujourd'hui");
    return out;
  });
  const n = (t: string) => norm(t);
  expect([r.janv, r.fevr, r.mars].map((x) => [n(x.label), n(x.short)])).toEqual(Array(3).fill(["Du 01/01/2026 au 31/03/2026", "1 janv. – 31 mars"]));
  expect([r.avril, r.mai].map((x) => [n(x.label), n(x.short)])).toEqual(Array(2).fill(["Du 01/04/2026 au 30/06/2026", "1 avr. – 30 juin"]));
  expect([r.nov, r.dec].map((x) => [n(x.label), n(x.short)])).toEqual(Array(2).fill(["Du 01/10/2026 au 31/12/2026", "1 oct. – 31 déc."])); // avant : « au 31/01/2027 » en novembre
});

test("période : la plage des dates courtes reste cohérente avec le libellé complet existant", async ({ page }) => {
  await openApp(page);
  const mismatches = await page.evaluate((presets) => {
    const w = window as any, bad: string[] = [];
    for (const now of [new Date(2026, 9, 29), new Date(2026, 10, 15), new Date(2026, 1, 10)])
    for (const l of [...presets, "Personnalisé"]) {
      if (l === "Personnalisé") w.setPeriodFromLabel(l, "2026-09-25", "2026-10-20"); else w.setPeriodFromLabel(l);
      const label = w.getPeriodDisplayLabel(now), r = w.getPeriodRange(now), f = (d: Date) => w.formatPeriodDate(d);
      const expected = l === "Aujourd'hui" || l === "Hier" ? w.formatPeriodDate(r.from, true) : `Du ${f(r.from)} au ${f(r.to)}`;
      if (label !== expected) bad.push(`${now.toDateString()} ${l}: « ${label} » ≠ « ${expected} »`);
    }
    w.setPeriodFromLabel("Aujourd'hui");
    return bad;
  }, PRESETS);
  expect(mismatches).toEqual([]);
});

test("mobile : le bouton de période affiche le nom et les dates courtes (320 à 430 px)", async ({ page }) => {
  await openApp(page);
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(400); // la mise en page mobile (menu replié) se stabilise après le redimensionnement
    for (const preset of [...PRESETS, "Personnalisé"]) {
      await page.evaluate((l) => {
        const w = window as any;
        if (l === "Personnalisé") w.applyPeriod("2025-12-30 → 2026-01-05", "2025-12-30", "2026-01-05"); else w.applyPeriod(l);
      }, preset);
      const m = await page.evaluate(() => {
        const q = (s: string) => document.querySelector(s) as HTMLElement;
        const r = (s: string) => q(s).getBoundingClientRect();
        const name = q("#period-name"), dates = q("#period-dates");
        return {
          nameText: name.textContent, datesText: dates.textContent,
          mobileShown: getComputedStyle(q(".period-btn__mobile")).display !== "none", fullLabelHidden: getComputedStyle(q("#period-label")).display === "none",
          nameCut: name.scrollWidth > name.clientWidth + 1, datesCut: dates.scrollWidth > dates.clientWidth + 1,
          btn: { l: r("#period-btn").left, r: r("#period-btn").right, h: r("#period-btn").height }, toggleRight: r("#sidebar-toggle").right, userLeft: r("#btn-user-menu").left,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      const tag = `${width}px · ${preset}`;
      expect(m.mobileShown, tag).toBe(true);
      expect(m.fullLabelHidden, tag).toBe(true);
      expect(m.nameText, tag).toBe(preset === "Personnalisé" ? "Personnalisé" : preset);
      expect(norm(m.datesText || ""), tag).toMatch(/\d/); // des dates sont bien affichées
      expect(m.nameCut, tag).toBe(false); // le nom n'est jamais tronqué
      expect(m.datesCut, tag).toBe(false); // ni les dates courtes
      expect(m.btn.h, tag).toBe(40);
      expect(m.btn.l, tag).toBeGreaterThanOrEqual(m.toggleRight); // ne recouvre pas le bouton de menu
      expect(m.btn.r, tag).toBeLessThanOrEqual(m.userLeft); // ne recouvre pas l'avatar
      expect(m.overflowX, tag).toBe(false); // pas de défilement horizontal de la page
    }
  }
});

test("mobile : choix d'une période dans la liste, puis retour par l'adresse partagée", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await expect(page.locator("#period-name")).toHaveText("Aujourd'hui");
  await page.click("#period-btn");
  const dd = await page.locator("#period-dropdown").boundingBox();
  expect(dd!.x).toBeGreaterThanOrEqual(0);
  expect(dd!.x + dd!.width).toBeLessThanOrEqual(390); // la liste tient dans l'écran
  await page.click('#period-dropdown [data-period="7 derniers jours"]');
  await loaded(page);
  await expect(page.locator("#period-name")).toHaveText("7 derniers jours");
  const expected = norm(await page.evaluate(() => (window as any).getPeriodShortDates()));
  expect(norm((await page.locator("#period-dates").textContent()) || "")).toBe(expected);
  expect(expected).toMatch(/–/); // une plage, pas un seul jour
  // adresse partagée : la période est restaurée avec ses dates
  await page.goto("/#tab=statistiques&p=Hier");
  await page.waitForFunction(() => typeof (window as any).initNavigation === "function");
  await expect(page.locator("#period-name")).toHaveText("Hier");
  expect(norm((await page.locator("#period-dates").textContent()) || "")).toBe(norm(await page.evaluate(() => (window as any).getPeriodShortDates())));
});

test("période : ordinateur inchangé (libellé seul, pas de dates courtes) ; mode sombre lisible sur mobile", async ({ page }) => {
  await openApp(page);
  await expect(page.locator("#period-label")).toBeVisible();
  await expect(page.locator("#period-label")).toHaveText("Aujourd'hui");
  await expect(page.locator(".period-btn__mobile")).toBeHidden();
  await page.setViewportSize({ width: 700, height: 800 }); // tablette étroite : libellé complet comme avant
  await expect(page.locator("#period-label")).toBeVisible();
  await expect(page.locator(".period-btn__mobile")).toBeHidden();

  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => document.documentElement.classList.add("dark-mode"));
  const colors = () => page.evaluate(() => ({
    name: getComputedStyle(document.getElementById("period-name")!).color,
    dates: getComputedStyle(document.getElementById("period-dates")!).color,
    bg: getComputedStyle(document.getElementById("period-btn")!).backgroundColor,
  }));
  // le bouton a une transition de 0,2 s : on attend la couleur finale
  await expect.poll(async () => lum((await colors()).bg)).toBeLessThan(80); // fond sombre
  const c = await colors();
  expect(lum(c.name)).toBeGreaterThan(150); // texte clair sur fond sombre
  expect(lum(c.dates)).toBeGreaterThan(90);
});

/* ───────────── Tous les champs des vues + exports Excel / Word ───────────── */

/** Contenu d'une archive ZIP (.xlsx, .docx) : nom → texte (les images sont lues comme du texte, seule leur présence compte). */
async function readZip(file: string): Promise<Map<string, string>> {
  const buf = await fs.readFile(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const skip = nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.set(name, (method === 8 ? zlib.inflateRawSync(data) : data).toString("utf8"));
    p += 46 + skip;
  }
  return out;
}
/** Chaque fichier XML de l'archive est bien formé (analyseur XML du navigateur). */
async function expectWellFormed(page: Page, zip: Map<string, string>) {
  for (const [name, xml] of zip) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    const ok = await page.evaluate((x) => !new DOMParser().parseFromString(x, "application/xml").getElementsByTagName("parsererror").length, xml);
    expect(ok, name).toBe(true);
  }
}

test("vues : chaque champ renvoyé par FormSolution devient une colonne (sous-objets à plat, listes au détail)", async ({ page }) => {
  await openApp(page);
  const r = await page.evaluate(() => {
    const w = window as any;
    const raw = {
      uuid: "u1", fileName: "V-1", lastUpdate: "2026-11-20T10:00:00Z", workflowStatus: "OPEN", application: "voyage", status: "x",
      voyage: {
        statut: "VALIDE", resume: "Client : ACME (AC1)", commentaire_libre: "RAS",
        Marchandise: { nom: "Ciment", nature: "Vrac", Emballage: { type: "Sac" } },
        Validateur2: { nom: "J. Doe", decision: "OK" },
        tags: ["urgent", "fragile"],
        briefings: [{ question: "EPI", reponse: "Oui" }],
        evenements: "texte des événements",
      },
    };
    const row = w.normalizeRow("voyage", raw);
    const cols = w.collectDynamicColumns([row], "voyage_principale");
    return { row, cols, labels: cols.map((c: string) => w.getColumnHeaderLabel("voyage_principale", c)) };
  });
  expect(r.row.Marchandise_nature).toBe("Vrac");
  expect(r.row.Marchandise_Emballage_type).toBe("Sac");
  expect(r.row.Marchandise_nom).toBeUndefined(); // déjà repris (« marchandise ») : pas de doublon
  expect(r.row.commentaire_libre).toBe("RAS");
  expect(r.row.tags).toBe("urgent, fragile"); // liste de valeurs simples → texte
  expect(r.row.briefings).toEqual([{ question: "EPI", reponse: "Oui" }]); // liste d'objets gardée telle quelle
  expect(r.row.voyage_evenements).toBe("texte des événements"); // ne remplace pas la liste Evenements
  expect(r.labels).toEqual(expect.arrayContaining([
    "Marchandise › Nature", "Marchandise › Emballage › Type", "Commentaire libre", "Tags", "Resume",
    "Validateur nom", "Decision validateur", // autrefois masqués
    "CLIENT", "Code client", "Nom client", // fusion + champs séparés
  ]));
  expect(r.labels).not.toContain("Référence"); // même valeur que N° voyage
  for (const hidden of ["UUID", "Application", "Workflow Status", "Status", "Briefings"]) expect(r.labels).not.toContain(hidden);
});

test("panneau de détail : les listes de la ligne (ex. briefings) en sous-tableaux", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  await page.evaluate(() => {
    Store.data.voyages_periode[0].briefings = [{ question: "Port des EPI", reponse: "Oui" }, { question: "Alcootest", reponse: "Négatif" }];
    document.dispatchEvent(new CustomEvent("jtrucks:data-ready"));
  });
  await page.waitForTimeout(500);
  await openRowDetail(page, "voyage", "tbody-voyage");
  await expect(drawer(page).locator(".row-drawer__section-name")).toHaveText(["Événements", "Briefings"]);
  const briefings = drawer(page).locator(".row-drawer__section").nth(1);
  await expect(briefings.locator(".row-drawer__count")).toHaveText("2");
  await expect(briefings).toContainText("Port des EPI");
  await expect(briefings.locator("th")).toHaveText(["Question", "Reponse"]);
});

test("un seul bouton « Exporter » par tableau, avec CSV, Excel, PDF et Word", async ({ page }) => {
  await openCommandes(page);
  const panel = page.locator("#tab-commande .panel", { has: page.locator("#tbody-commande") });
  await expect(panel.locator(".export-menu__toggle")).toHaveCount(1);
  await expect(panel.getByRole("button", { name: /Exporter en (CSV|PDF)/ })).toHaveCount(0);
  await panel.locator(".export-menu__toggle").click();
  await expect(panel.locator(".export-menu__item .export-menu__name")).toHaveText(["CSV", "Excel", "PDF", "Word"]);
  // « Colonnes » reste juste avant le menu
  expect(await panel.locator(".panel__header .col-tools__btn + .export-menu").count()).toBe(1);
  // Partout (tableaux, statistiques, alertes, Facturation) : plus aucun bouton CSV/PDF hors d'un menu.
  const loose = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button")).filter((b) => /Exporter en (CSV|PDF)/.test(b.textContent || "") && !b.closest(".export-menu")).length);
  expect(loose).toBe(0);
});

test("export Excel : vrai .xlsx, nombres et dates reconnus, téléphone et références en texte", async ({ page }) => {
  await openCommandes(page, 3);
  await exportAs(page, "#btn-commande-csv", "xlsx");
  await expect(page.locator("#modal-pdf-fields-title")).toHaveText("Choisir les champs à exporter (Excel)");
  await expect(page.locator("#btn-pdf-fields-confirm")).toHaveText("Exporter en Excel");
  await page.getByRole("button", { name: "Aucune" }).click();
  for (const f of ["N° Commande", "Montant", "Date commande", "Contact client"]) await field(page, f).locator("input").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/^commandes_aujourd-hui_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const zip = await readZip((await dl.path())!);
  expect([...zip.keys()]).toEqual(expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/styles.xml"]));
  const sheet = zip.get("xl/worksheets/sheet1.xml")!;
  expect(sheet).toContain('<autoFilter ref="A1:D4"/>');
  expect(sheet).toContain('state="frozen"');
  expect(sheet).toMatch(/<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">N° Commande<\/t>/); // en-tête stylé
  expect(sheet).toMatch(/<c r="B2" s="\d+"><v>1250000<\/v><\/c>/); // montant : nombre
  expect(sheet).toMatch(/<c r="C2" s="\d+"><v>46315<\/v><\/c>/); // 20/10/2026 : date Excel
  expect(sheet).toContain('<t xml:space="preserve">690000000</t>'); // téléphone : texte
  expect(sheet).toContain('<t xml:space="preserve">CMD-0001</t>');
  expect(zip.get("xl/styles.xml")).toContain('formatCode="dd/mm/yyyy"');
  await expectWellFormed(page, zip);
});

test("export Word : papier à en-tête, champs sans limite, en-tête de tableau répété", async ({ page }) => {
  await openCommandes(page, 3);
  await exportAs(page, "#btn-commande-pdf", "docx");
  await expect(page.locator("#modal-pdf-fields-title")).toHaveText("Choisir les champs à exporter (Word)");
  await expect(page.locator("#btn-pdf-fields-confirm")).toHaveText("Générer le document Word");
  await expect(page.locator('#modal-pdf-fields [data-fields-preset="all"]')).toBeVisible(); // plus de maximum
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(7);
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/^commandes_aujourd-hui_\d{4}-\d{2}-\d{2}\.docx$/);
  const zip = await readZip((await dl.path())!);
  const doc = zip.get("word/document.xml")!;
  expect(doc).toContain("JTrucks Monitor — Commandes");
  expect(doc).toMatch(/Période : Aujourd.hui/);
  expect(doc).toContain("3 lignes exportées");
  expect(doc).toContain("<w:tblHeader/>");
  expect(doc).toContain('w:orient="landscape"'); // 7 champs : paysage, comme le PDF
  expect(doc).toContain("CMD-0001");
  expect(zip.get("word/header1.xml")).toContain('r:embed="rIdBg"');
  expect([...zip.keys()]).toContain("word/media/fond.jpeg"); // fond paysage du PDF
  expect(zip.get("word/footer1.xml")).toContain("NUMPAGES");
  await expectWellFormed(page, zip);

  // Le menu redemande un PDF ensuite : fenêtre et bouton reviennent au PDF.
  await exportAs(page, "#btn-commande-pdf", "pdf");
  await expect(page.locator("#modal-pdf-fields-title")).toHaveText("Choisir les champs à exporter (PDF)");
});

test("fiche : export Excel (une feuille par sous-tableau) et Word", async ({ page }) => {
  await openApp(page);
  await seedDetailData(page);
  await openRowDetail(page, "caisse", "tbody-caisse");
  const [x] = await Promise.all([page.waitForEvent("download"), ficheExport(page, "xlsx")]);
  expect(x.suggestedFilename()).toMatch(/^fiche-op-9_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xz = await readZip((await x.path())!);
  expect(xz.get("xl/workbook.xml")).toContain('name="Fiche"');
  expect(xz.get("xl/workbook.xml")).toContain('name="Motifs"');
  expect(xz.get("xl/worksheets/sheet1.xml")).toContain("Décaissement");
  expect(xz.get("xl/worksheets/sheet2.xml")).toContain("Carburant");
  expect(xz.get("xl/worksheets/sheet2.xml")).toMatch(/<v>150000<\/v>/); // « 150 000 FCFA » → nombre
  await expectWellFormed(page, xz);
  await expect(drawer(page).locator(".export-menu__list")).toBeHidden(); // la liste se referme après l'export

  const [w] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), ficheExport(page, "docx")]);
  expect(w.suggestedFilename()).toMatch(/^fiche-op-9_\d{4}-\d{2}-\d{2}\.docx$/);
  const wz = await readZip((await w.path())!);
  const doc = wz.get("word/document.xml")!;
  expect(doc).toContain("JTrucks Monitor — Fiche OP-9");
  expect(doc).toContain("Motifs");
  expect(doc).toContain("Carburant");
  await expectWellFormed(page, wz);
});

test("Employés et Parc de véhicules : tous les champs des fiches Administration", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    Store.employes = [{ matricule: "M1", nom: "Doe", prenoms: "John", fonction: "Chauffeur", telephone: "690000000", lieu_service: "Douala",
      email: "j@x.cm", date_embauche: "2020-01-15", permis_conduire: "C", uuid: "x" }];
    Store.vehicules = [{ immatriculation: "LT-1", categorie: "Tracteur", identifiant: "T1", chassis_tr: "CH1", marque: "Volvo", modele: "FH", annee: 2019, couleur: "Blanc" }];
    (window as any).switchTab("administration");
    (window as any).renderAdministration();
  });
  const cols = await page.evaluate(() => ColumnManager.describe());
  expect(cols.employes.all).toEqual(expect.arrayContaining(["Matricule", "Prénom", "Lieu", "Email", "Date embauche", "Permis conduire"]));
  for (const no of ["UUID", "Prenoms", "Lieu service"]) expect(cols.employes.all).not.toContain(no);
  expect(cols["vehicules-parc"].all).toEqual(expect.arrayContaining(["Châssis", "Annee", "Couleur"]));
  expect(cols["vehicules-parc"].all).not.toContain("Chassis tr");
  await expect(page.locator("#tbody-employes")).toContainText("15/01/2020"); // date formatée
});
