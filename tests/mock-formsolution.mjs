// Faux FormSolution pour les tests : login demo/demo, vues protégées par cookie.
import http from "node:http";

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/portal/rest/auth/me") {
      const ok = req.headers.authorization === "Basic " + Buffer.from("demo:demo").toString("base64");
      if (!ok) return json(401, { error: "unauthorized" });
      return json(200, { account: { fullName: "Demo User", login: "demo" } }, {
        "Set-Cookie": ["JSESSIONID=sess-ok; Domain=gm.guichet.africa; Path=/portal; HttpOnly; Secure; SameSite=Lax"],
      });
    }
    if (url.pathname.startsWith("/portal/rest/view/")) {
      if (!(req.headers.cookie || "").includes("JSESSIONID=sess-ok")) return json(401, { error: "unauthorized" });
      return json(200, { rows: [], total: 0 });
    }
    json(404, { error: "not_found" });
  })
  .listen(9444, () => console.log("mock FormSolution :9444"));
