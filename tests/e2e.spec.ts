import { promises as fs } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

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
  for (const path of ["/", "/index.html"]) {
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
    if (!["localhost", "tile.openstreetmap.org", "fonts.googleapis.com", "fonts.gstatic.com"].some((h) => u.hostname.endsWith(h)) && u.protocol.startsWith("http"))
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
    .toBe("objectfunctionobject");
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
  await page.evaluate(() => (window as any).fetchWithCookies("/api/rest/view/x/query").catch(() => {}));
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

test("contact : validation, anti-spam et erreur claire si non configuré", async ({ request, page }) => {
  const ok = { firstname: "A", lastname: "B", email: "a@b.co", message: "Bonjour" };
  expect((await request.post("/api/contact", { data: { ...ok, email: "pas-un-email" } })).status()).toBe(400);
  expect((await request.post("/api/contact", { data: { ...ok, website: "http://spam" } })).status()).toBe(200); // piège
  expect((await request.post("/api/contact", { data: ok })).status()).toBe(503); // pas de RESEND_API_KEY en test

  await page.goto("/contact");
  await page.fill("#firstname", "A");
  await page.fill("#lastname", "B");
  await page.fill("#email", "a@b.co");
  await page.fill("#message", "Bonjour");
  await page.click('.contact-form button[type="submit"]');
  await expect(page.locator("#contact-status")).toBeVisible();
  await expect(page.locator("#contact-status")).toContainText("échoué");
});

test("pages vitrine et anciennes URLs", async ({ page, request }) => {
  for (const p of ["/landing-page", "/contact", "/landing-page.html", "/contact.html", "/login.html"]) {
    expect((await request.get(p)).status(), p).toBe(200);
  }
  await page.goto("/landing-page");
  expect(await page.evaluate(() => (document.querySelector('img[src*="trucks"]') as HTMLImageElement).currentSrc)).toContain("trucks.webp");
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

  // Skeleton : classe posée dès le rendu serveur, état annoncé, voile visible sur un panneau
  await expect(page.locator("body")).toHaveClass(/is-loading--initial/);
  await expect(page.locator(".main-zone")).toHaveAttribute("aria-busy", "true");
  const veil = await page.locator("#tab-dashboard .panel__body").first()
    .evaluate((el) => getComputedStyle(el, "::after").content);
  expect(veil).toBe('""');
  await expect(page.locator(".sidebar__status-text")).toContainText(/Chargement/);
  await expect(page.locator(".sidebar__status")).toHaveClass(/sidebar__status--loading/);

  // Fin du chargement : skeleton retiré, badge à l'heure
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });
  await expect(page.locator(".main-zone")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator(".sidebar__status-text")).toContainText(/Mis à jour à \d{2}:\d{2}/);
  expect(await page.locator("body").textContent()).not.toContain("Système opérationnel");
  expect(await page.locator("#update-badge, .live-badge").count()).toBe(0);
  const after = await page.locator("#tab-dashboard .panel__body").first()
    .evaluate((el) => getComputedStyle(el, "::after").content);
  expect(after).not.toBe('""');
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

  await request.get(`${MOCK}/config?fail=`); // le service revient
  await page.click('#partial-banner [data-action="refresh"]');
  await expect(page.locator("#partial-banner")).toBeHidden({ timeout: 15_000 });
  await expect(statusText(page)).toContainText(/Mis à jour à/);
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

  await page.click("#btn-voyages-recents-csv"); // aucune donnée -> avant : alert()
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
  expect(await shownHeaders(page)).toEqual(DESKTOP_COLS);
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("7/24");
  // masquées à l'écran mais présentes (recherche, tri et exports les voient)
  expect(await page.locator("#tbody-commande > tr:first-child > td").count()).toBe(24);
  await expect(page.locator("#tbody-commande > tr:first-child > td", { hasText: "Ciment" })).toBeHidden();
  await page.fill("#search-commande", "ciment"); // la recherche porte aussi sur les colonnes masquées
  await expect(page.locator("#search-commande-count")).toContainText("3");
});

test("bouton « Colonnes » : choix mémorisé, retour aux colonnes par défaut", async ({ page }) => {
  await openCommandes(page);
  await page.click("#tab-commande .col-tools__btn");
  await expect(page.locator("#col-popover")).toBeVisible();
  await expect(page.locator("#col-popover input[data-col-id]")).toHaveCount(24);

  const row = (label: string) => page.locator("#col-popover .col-popover__item", { hasText: label });
  await row("Marchandise").locator("input").check();
  await row("Montant").locator("input").uncheck();
  expect(await shownHeaders(page)).toEqual(
    ["Statut", "N° Commande", "Date commande", "CLIENT", "Lieu chargement", "Lieu livraison", "Marchandise"],
  );
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("7/24");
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
  expect((await shownHeaders(page)).length).toBe(24);
  await expect(page.locator("#tab-commande .col-tools__btn")).toContainText("24/24");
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
  await page.click("#btn-commande-csv");
  await expect(page.locator("#modal-pdf-fields")).toBeVisible();
  await expect(page.locator("#modal-pdf-fields-title")).toContainText("CSV");
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(7);
  await expect(page.locator("#btn-pdf-fields-confirm")).toHaveText("Exporter en CSV");

  await page.getByRole("button", { name: "Tout cocher" }).click();
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(24);
  await page.getByRole("button", { name: "Aucune" }).click();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeDisabled();

  await field(page, "Montant").locator("input").check();
  await field(page, "Marchandise").locator("input").check(); // colonne masquée à l'écran : exportable
  await field(page, "Statut").locator("input").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/^commandes_\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = (await fs.readFile((await dl.path())!, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(csv[0]).toBe("Montant;Marchandise;Statut"); // ordre = ordre de sélection
  expect(csv.length).toBe(4); // en-tête + 3 commandes
  expect(csv[1].split(";")[1]).toBe("Ciment");
});

test("export PDF : 3 à 8 champs, pas de « Tout cocher »", async ({ page }) => {
  await openCommandes(page);
  await page.click("#btn-commande-pdf");
  await expect(page.locator("#modal-pdf-fields-title")).toContainText("PDF");
  await expect(page.getByRole("button", { name: "Tout cocher" })).toBeHidden();
  await expect(page.locator("#pdf-fields-available input:checked")).toHaveCount(7);
  await expect(page.locator("#pdf-fields-available input:not(:checked)").first()).toBeEnabled(); // 7 < 8
  await field(page, "Marchandise").locator("input").check(); // 8e champ : maximum atteint
  await expect(page.locator("#pdf-fields-available input:not(:checked)").first()).toBeDisabled();

  await page.getByRole("button", { name: "Aucune" }).click();
  await field(page, "Statut").locator("input").check();
  await field(page, "Montant").locator("input").check();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeDisabled(); // 2 < 3
  await field(page, "Marchandise").locator("input").check();
  await expect(page.locator("#btn-pdf-fields-confirm")).toBeEnabled();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), page.click("#btn-pdf-fields-confirm")]);
  expect(dl.suggestedFilename()).toMatch(/\.pdf$/);
});

test("tablette : 6 colonnes prioritaires", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  await openCommandes(page);
  expect(await shownHeaders(page)).toEqual(["Statut", "N° Commande", "Date commande", "CLIENT", "Montant", "Lieu chargement"]);
});

test("mobile : 4 colonnes en cartes, détail complet au toucher", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCommandes(page);
  expect(await shownHeaders(page)).toEqual(["Statut", "N° Commande", "CLIENT", "Montant"]);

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
  expect(await drawer.locator(".row-drawer__item").count()).toBe(24);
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
