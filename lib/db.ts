/**
 * Base SQLite du Monitor (rapports enregistrés ; plus tard, la facturation).
 *
 * `node:sqlite` est intégré à Node (≥ 22.13) : aucune dépendance native.
 * Le fichier vit dans DATA_DIR (volume persistant sur le VPS, `./data` en
 * local) ; il ne doit PAS être déployé sur un hébergement serverless dont
 * le disque est éphémère (Vercel…).
 *
 * Schéma versionné par `PRAGMA user_version` : chaque entrée de MIGRATIONS
 * s'applique une seule fois, dans une transaction.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { REPORT_TEMPLATES } from "./report-templates";

const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  // 1 — rapports enregistrés et modèles fournis
  (db) => {
    db.exec(`
      CREATE TABLE reports (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL,
        module      TEXT    NOT NULL,
        description TEXT    NOT NULL DEFAULT '',
        definition  TEXT    NOT NULL,           -- JSON (voir lib/reports.ts)
        is_template INTEGER NOT NULL DEFAULT 0, -- 1 = modèle fourni, lecture seule
        created_by  TEXT    NOT NULL,
        updated_by  TEXT    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX reports_module ON reports(module);
    `);
    const insert = db.prepare(
      `INSERT INTO reports (name, module, description, definition, is_template, created_by, updated_by)
       VALUES (?, ?, ?, ?, 1, 'modèle', 'modèle')`
    );
    for (const t of REPORT_TEMPLATES) {
      insert.run(t.name, t.module, t.description, JSON.stringify(t.definition));
    }
  },
];

let instance: DatabaseSync | null = null;

export function dataDir(): string {
  // turbopackIgnore : le dossier de données n'est pas du code à embarquer
  // dans la sortie standalone (sinon tout le projet y serait copié).
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR || path.join(process.cwd(), "data"));
}

export function db(): DatabaseSync {
  if (instance) return instance;
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const database = new DatabaseSync(path.join(dir, "monitor.db"));
  database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(database);
  instance = database;
  return database;
}

function migrate(database: DatabaseSync): void {
  const row = database.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    database.exec("BEGIN IMMEDIATE");
    try {
      MIGRATIONS[v](database);
      database.exec(`PRAGMA user_version = ${v + 1}`);
      database.exec("COMMIT");
    } catch (err) {
      database.exec("ROLLBACK");
      throw err;
    }
  }
}
