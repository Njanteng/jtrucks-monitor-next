import fs from "node:fs";
import path from "node:path";

/** Lit le fragment HTML (contenu du <body>) d'une page d'origine. Exécuté au build. */
export function readLegacyHtml(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "legacy", `${name}.html`), "utf8");
}
