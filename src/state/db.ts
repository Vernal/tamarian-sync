import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

// SQLite is a cache. Webflow items carry their Open Loom ID, so losing this file only means
// one slower run that re-checks content and re-processes images.

export type Kind = "design" | "dealer";

export interface ItemRow {
  kind: Kind;
  source_id: string;
  webflow_id: string;
  content_hash: string;
}

export interface ImageRow {
  source_url: string;
  etag: string | null;
  last_modified: string | null;
  settings_version: number;
  card_asset_id: string | null;
  card_url: string | null;
  detail_asset_id: string;
  detail_url: string;
}

const MIGRATIONS = [
  `CREATE TABLE items (
     kind TEXT NOT NULL,
     source_id TEXT NOT NULL,
     webflow_id TEXT NOT NULL,
     content_hash TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (kind, source_id)
   );
   CREATE TABLE images (
     source_url TEXT PRIMARY KEY,
     etag TEXT,
     last_modified TEXT,
     settings_version INTEGER NOT NULL,
     card_asset_id TEXT,
     card_url TEXT,
     detail_asset_id TEXT NOT NULL,
     detail_url TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     started_at TEXT NOT NULL,
     finished_at TEXT,
     mode TEXT NOT NULL,
     outcome TEXT,
     summary TEXT
   );`,
];

export class StateDb {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate() {
    const version = (this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.db.exec("BEGIN");
      this.db.exec(MIGRATIONS[v]!);
      this.db.exec(`PRAGMA user_version = ${v + 1}`);
      this.db.exec("COMMIT");
    }
  }

  getItem(kind: Kind, sourceId: string): ItemRow | undefined {
    return this.db
      .prepare("SELECT kind, source_id, webflow_id, content_hash FROM items WHERE kind = ? AND source_id = ?")
      .get(kind, sourceId) as ItemRow | undefined;
  }

  putItem(row: ItemRow) {
    this.db
      .prepare(
        `INSERT INTO items (kind, source_id, webflow_id, content_hash, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (kind, source_id) DO UPDATE SET webflow_id = excluded.webflow_id,
           content_hash = excluded.content_hash, updated_at = excluded.updated_at`,
      )
      .run(row.kind, row.source_id, row.webflow_id, row.content_hash, new Date().toISOString());
  }

  getImage(sourceUrl: string): ImageRow | undefined {
    return this.db.prepare("SELECT * FROM images WHERE source_url = ?").get(sourceUrl) as ImageRow | undefined;
  }

  putImage(row: ImageRow) {
    this.db
      .prepare(
        `INSERT INTO images (source_url, etag, last_modified, settings_version, card_asset_id, card_url,
           detail_asset_id, detail_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_url) DO UPDATE SET etag = excluded.etag, last_modified = excluded.last_modified,
           settings_version = excluded.settings_version, card_asset_id = excluded.card_asset_id,
           card_url = excluded.card_url, detail_asset_id = excluded.detail_asset_id,
           detail_url = excluded.detail_url, updated_at = excluded.updated_at`,
      )
      .run(
        row.source_url,
        row.etag,
        row.last_modified,
        row.settings_version,
        row.card_asset_id,
        row.card_url,
        row.detail_asset_id,
        row.detail_url,
        new Date().toISOString(),
      );
  }

  startRun(mode: string): number {
    const r = this.db.prepare("INSERT INTO runs (started_at, mode) VALUES (?, ?)").run(new Date().toISOString(), mode);
    return Number(r.lastInsertRowid);
  }

  finishRun(id: number, outcome: string, summary: unknown) {
    this.db
      .prepare("UPDATE runs SET finished_at = ?, outcome = ?, summary = ? WHERE id = ?")
      .run(new Date().toISOString(), outcome, JSON.stringify(summary), id);
  }

  close() {
    this.db.close();
  }
}
