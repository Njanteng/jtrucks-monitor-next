// Faux FormSolution pour les tests : login demo/demo, vues protégées par cookie.
import http from "node:http";

let delay = 0; // latence artificielle des vues (ms), réglable par les tests
let fail = []; // noms de vues en erreur 500 ("*" = toutes)
let views = 0; // nombre de requêtes de vues reçues

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/__mock/config") {
      delay = Number(url.searchParams.get("delay") || 0);
      fail = (url.searchParams.get("fail") || "").split(",").filter(Boolean);
      return json(200, { delay, fail });
    }
    if (url.pathname === "/__mock/stats") return json(200, { views });
    if (url.pathname === "/portal/rest/auth/me") {
      const ok = req.headers.authorization === "Basic " + Buffer.from("demo:demo").toString("base64");
      if (!ok) return json(401, { error: "unauthorized" });
      return json(200, { account: { fullName: "Demo User", login: "demo" } }, {
        "Set-Cookie": ["JSESSIONID=sess-ok; Domain=gm.guichet.africa; Path=/portal; HttpOnly; Secure; SameSite=Lax"],
      });
    }
    if (url.pathname.startsWith("/portal/rest/view/")) {
      if (!(req.headers.cookie || "").includes("JSESSIONID=sess-ok")) return json(401, { error: "unauthorized" });
      views += 1;
      const name = url.pathname.split("/")[4]; // /portal/rest/view/<name>/query
      const down = fail.includes("*") || fail.includes(name);
      return void setTimeout(() => (down ? json(500, { error: "boom" }) : json(200, [])), delay);
    }
    // Tables (jtrucks_vehicules, jtrucks_employes) : vides. Hors compteur `views`.
    if (url.pathname.startsWith("/portal/rest/execute/_/data/public/")) {
      if (!(req.headers.cookie || "").includes("JSESSIONID=sess-ok")) return json(401, { error: "unauthorized" });
      const name = url.pathname.split("/").pop();
      const down = fail.includes("*") || fail.includes(name);
      return void setTimeout(() => (down ? json(500, { error: "boom" }) : json(200, { columns: [], results: [] })), delay);
    }
    json(404, { error: "not_found" });
  })
  .listen(9444, () => console.log("mock FormSolution :9444"));
