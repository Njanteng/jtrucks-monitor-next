// Faux FormSolution pour les tests : login demo/demo, vues protégées par cookie.
import http from "node:http";

let delay = 0; // latence artificielle des vues (ms), réglable par les tests
let fail = []; // noms de vues en erreur 500 ("*" = toutes)
let views = 0; // nombre de requêtes de vues reçues

// Tables de la facturation du Monitor (/api/factures) : colonnes comme sur gm, aucune ligne.
const STR = (...names) => names.map((name) => ({ name, type: "STRING" }));
const typed = (type, ...names) => names.map((name) => ({ name, type }));
const TABLES = {
  jtrucks_facture: [
    ...STR("identifiant", "source", "reference_source", "numero_commande", "code_client", "client", "numero_bon_commande", "description", "unite"),
    ...typed("DOUBLE", "prix_unitaire", "quantite", "pourcentage_avance", "montant_avance"),
    ...typed("DATE", "date_chargement"), ...STR("lieu_chargement"), ...typed("DATE", "date_livraison"),
    ...STR("lieu_livraison", "marchandise", "references_colis", "immatriculation", "numero_bordereau_livraison", "logisticien", "commercial", "numero_facture"),
    ...typed("BOOLEAN", "avance_facturee", "facturee"), ...STR("client_final"), ...typed("DOUBLE", "poids"), ...typed("BOOLEAN", "tva_ligne"),
  ],
  jtrucks_clients: [
    ...STR("nom", "code", "niu", "rc", "ville", "bp", "mode_paiement", "telephone", "email", "adresse", "nature", "type_compte"),
    ...typed("INTEGER", "compteur_facture_avance", "compteur_facture_avoir", "compteur_facture_globale", "compteur_facture_proforma"),
  ],
  jtrucks_banques: STR("banque", "rib"),
  jtrucks_unites: STR("unite"),
  jtrucks_factures_emises: [
    ...typed("INTEGER", "id"), ...STR("reference", "type", "statut", "client", "code_client", "facture_liee"),
    ...typed("DOUBLE", "montant_brut_ht", "montant_remise", "montant_net_ht", "montant_tva", "montant_ttc", "montant_avance", "montant_solde"),
    ...typed("DATE", "date_echeance"), ...STR("created_by"), ...typed("DATETIME", "created_at"), ...STR("emitted_by"), ...typed("DATETIME", "emitted_at"), ...STR("contenu"),
  ],
  jtrucks_factures_suivi: [
    ...typed("INTEGER", "id", "facture_id"), ...STR("reference", "type"), ...typed("DATE", "date_evenement"), ...typed("DOUBLE", "montant"),
    ...STR("mode_paiement", "reference_paiement", "commentaire", "created_by"), ...typed("DATETIME", "created_at"),
  ],
};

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
      // Session déjà ouverte (cookie rejoué par les routes /api du Monitor : factures…).
      if ((req.headers.cookie || "").includes("JSESSIONID=sess-ok") && !req.headers.authorization) {
        return json(200, { account: { fullName: "Demo User", login: "demo", name: "demo" } });
      }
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
    // Schéma d'une table (colonnes) : tables de la facturation seulement.
    if (url.pathname.startsWith("/portal/rest/datacollection/_/data/public/")) {
      if (!(req.headers.cookie || "").includes("JSESSIONID=sess-ok")) return json(401, { error: "unauthorized" });
      const name = url.pathname.split("/").pop();
      if (!TABLES[name]) return json(404, { error: "not_found" });
      return json(200, { name, fields: TABLES[name].map((f) => ({ ...f, primaryKey: false, nullable: true })) });
    }
    // Tables (jtrucks_vehicules, jtrucks_employes, facturation) : vides. Hors compteur `views`.
    if (url.pathname.startsWith("/portal/rest/execute/_/data/public/")) {
      if (!(req.headers.cookie || "").includes("JSESSIONID=sess-ok")) return json(401, { error: "unauthorized" });
      const name = url.pathname.split("/").pop();
      const down = fail.includes("*") || fail.includes(name);
      const columns = TABLES[name] || [];
      return void setTimeout(() => (down ? json(500, { error: "boom" }) : json(200, { columns, results: [] })), delay);
    }
    json(404, { error: "not_found" });
  })
  .listen(9444, () => console.log("mock FormSolution :9444"));
