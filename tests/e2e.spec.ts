import { expect, test, type Page } from "@playwright/test";

// Chaque test utilise sa propre "IP" (x-forwarded-for) pour isoler le limiteur de débit.
let n = 0;
test.beforeEach(async ({ context }) => {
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
