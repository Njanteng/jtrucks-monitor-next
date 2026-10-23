import fs from "node:fs";
import path from "node:path";

/** Lit le fragment HTML (contenu du <body>) d'une page d'origine. Exécuté au build. */
export function readLegacyHtml(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "legacy", `${name}.html`), "utf8");
}

/** URL du bundle JS (avec hash) généré par scripts/build-legacy.mjs. */
export function getBundle(name: "dashboard" | "login" | "contact"): string {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "legacy", "manifest.json"), "utf8"),
  ) as Record<string, string>;
  if (!manifest[name]) throw new Error(`Bundle "${name}" introuvable : lancez npm run build:legacy`);
  return manifest[name];
}
