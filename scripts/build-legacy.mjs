/**
 * Prépare les ressources front "historiques" :
 *  1. copie les librairies npm (bootstrap, chart.js, jsPDF…) dans
 *     public/vendor  -> plus aucune dépendance à un CDN externe ;
 *  2. concatène + minifie les scripts de legacy-src/js en bundles avec hash
 *     de contenu (cache longue durée) dans public/assets/dist ;
 *  3. écrit legacy/manifest.json (nom des bundles) lu par les pages.
 *
 * Lancé automatiquement avant `dev` et `build`.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { transform } from "esbuild";

const root = process.cwd();
const nm = (...p) => path.join(root, "node_modules", ...p);
const pub = (...p) => path.join(root, "public", ...p);

// ---------- 1. vendor ----------
const VENDOR = [
  ["bootstrap/dist/css/bootstrap.min.css", "bootstrap/bootstrap.min.css"],
  ["bootstrap/dist/js/bootstrap.bundle.min.js", "bootstrap/bootstrap.bundle.min.js"],
  ["bootstrap-icons/font/bootstrap-icons.min.css", "bootstrap-icons/bootstrap-icons.min.css"],
  ["bootstrap-icons/font/fonts", "bootstrap-icons/fonts"],
  ["chart.js/dist/chart.umd.js", "chart.js/chart.umd.js"],
  ["jspdf/dist/jspdf.umd.min.js", "jspdf/jspdf.umd.min.js"],
  ["jspdf-autotable/dist/jspdf.plugin.autotable.min.js", "jspdf-autotable/jspdf.plugin.autotable.min.js"],
];
fs.rmSync(pub("vendor"), { recursive: true, force: true });
for (const [from, to] of VENDOR) {
  const dest = pub("vendor", to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(nm(from), dest, { recursive: true });
}

// ---------- 2. bundles ----------
// L'ORDRE est celui des <script> d'origine : les fichiers partagent des
// variables globales (const/function de haut niveau).
const BUNDLES = {
  dashboard: [
    "lazy-libs.js", "api/session.js", "auth.js", "period.js", "formatters.js",
    "api/formsolution.js", "metrics.js", "carburation-rapport.js", "charts.js", "tables.js", "report-builder.js",
    "zip.js", "export-pdf.js", "rapport-journalier.js", "factures.js", "dossier-edit.js", "export-csv.js", "export-xlsx.js", "export-docx.js", "export-menu.js",
    "statistiques.js", "navigation.js",
    "dashboard.js", "apps.js", "export-pdf-facturation.js", "export-fiche.js", "exploitation.js", "alerts.js",
    "modals.js", "toast.js", "state.js", "columns.js", "ux.js", "loading.js", "app.js",
  ],
  login: ["api/session.js", "auth.js", "login-page.js"],
};

const distDir = pub("assets", "dist");
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const manifest = {};
for (const [name, files] of Object.entries(BUNDLES)) {
  const source = files
    .map((f) => `/* ${f} */\n` + fs.readFileSync(path.join(root, "legacy-src", "js", f), "utf8"))
    .join("\n;\n");
  // Pas de renommage d'identifiants : les scripts s'appellent entre eux et
  // depuis les attributs onclick="" du HTML par leur nom global.
  const { code } = await transform(source, {
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: "none",
    target: "es2019",
  });
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 10);
  const file = `${name}.${hash}.js`;
  fs.writeFileSync(path.join(distDir, file), code);
  manifest[name] = `/assets/dist/${file}`;
  console.log(`  ${file}  ${(source.length / 1024).toFixed(0)} Ko -> ${(code.length / 1024).toFixed(0)} Ko`);
}

// ---------- 3. manifest ----------
fs.writeFileSync(path.join(root, "legacy", "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("legacy: vendor + bundles OK");
