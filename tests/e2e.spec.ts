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

test("rafraîchissement automatique toutes les 5 minutes", async ({ page, request }) => {
  await page.clock.install();
  await login(page);
  await page.waitForURL("**/");
  await expect(page.locator("body")).not.toHaveClass(/is-loading/, { timeout: 15_000 });

  const count = async () => (await (await request.get(`${MOCK}/stats`)).json()).views as number;
  const before = await count();
  expect(before).toBeGreaterThan(0);

  await page.clock.fastForward(2 * 60_000); // trop tôt : rien ne doit partir
  await page.waitForTimeout(500);
  expect(await count()).toBe(before);

  await page.clock.fastForward(4 * 60_000); // > 5 min depuis le dernier chargement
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
