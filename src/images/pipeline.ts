import type { OpenLoomClient } from "../openloom/client.ts";
import type { ImageRow, StateDb } from "../state/db.ts";
import { fetchWithRetry } from "../util/http.ts";
import { log } from "../util/log.ts";
import { slugify } from "../util/text.ts";
import type { ImageRef, WebflowClient } from "../webflow/client.ts";
import type { SourcePhoto } from "./order.ts";
import { IMAGE_SETTINGS_VERSION, makeCard, makeDetail } from "./resize.ts";

export interface ResolvedPhoto {
  source: SourcePhoto;
  /** Stable identity of the source file's version: changes when the file is replaced. */
  version: string;
  detail: ImageRef | null;
  card: ImageRef | null;
  /** In a dry run: what would happen to this photo. */
  action: "reuse" | "process";
}

export interface PipelineDeps {
  openloom: OpenLoomClient;
  webflow: WebflowClient;
  db: StateDb;
  siteId: string;
  dryRun: boolean;
  reprocess: boolean;
}

export class ImagePipeline {
  processed = 0;
  reused = 0;
  failed: { url: string; error: string }[] = [];

  constructor(private deps: PipelineDeps) {}

  /**
   * Make sure each photo exists in Webflow as WebP. The main photo also gets a card-sized copy.
   * Unchanged photos (same URL, 304 on If-None-Match, same settings version) are reused.
   */
  async resolve(designTitle: string, photos: SourcePhoto[], mainIndex = 0): Promise<ResolvedPhoto[]> {
    const out: ResolvedPhoto[] = [];
    for (const [i, photo] of photos.entries()) {
      try {
        out.push(await this.resolveOne(designTitle, photo, i === mainIndex));
      } catch (err) {
        // One bad file shouldn't sink the design; it's reported and the photo is skipped this run.
        log.warn(`Photo failed, skipping this run`, { url: photo.url, err: String(err) });
        this.failed.push({ url: photo.url, error: String(err) });
      }
    }
    return out;
  }

  private async resolveOne(title: string, photo: SourcePhoto, needCard: boolean): Promise<ResolvedPhoto> {
    const { db, dryRun, reprocess } = this.deps;
    const row = db.getImage(photo.url);
    const current = row && !reprocess && row.settings_version === IMAGE_SETTINGS_VERSION ? row : undefined;

    const headers: Record<string, string> = this.deps.openloom.isOwnUrl(photo.url) ? this.deps.openloom.authHeaders() : {};
    if (current?.etag) headers["If-None-Match"] = current.etag;
    const res = await fetchWithRetry(photo.url, { headers }, { retries: 3, okStatuses: [304] });
    const etag = res.headers.get("etag");

    if (res.status === 304 && current) {
      await res.body?.cancel();
      if (needCard && !current.card_url) {
        // Became the main photo since last run: it needs a card copy, so fetch it whole.
        return this.process(title, photo, needCard, current, null);
      }
      this.reused++;
      return this.toResolved(photo, current, "reuse");
    }
    if (dryRun) {
      await res.body?.cancel();
      this.processed++;
      return { source: photo, version: `${photo.url}#${etag ?? photo.lastModified ?? ""}`, detail: null, card: null, action: "process" };
    }
    const data = new Uint8Array(await res.arrayBuffer());
    return this.process(title, photo, needCard, undefined, { data, etag });
  }

  private async process(
    title: string,
    photo: SourcePhoto,
    needCard: boolean,
    existing: ImageRow | undefined,
    fetched: { data: Uint8Array; etag: string | null } | null,
  ): Promise<ResolvedPhoto> {
    const { webflow, siteId, db, dryRun } = this.deps;
    if (dryRun) {
      this.processed++;
      return { source: photo, version: this.version(photo, existing?.etag ?? null), detail: null, card: null, action: "process" };
    }
    let data = fetched?.data;
    let etag = fetched?.etag ?? existing?.etag ?? null;
    if (!data) {
      const res = await fetchWithRetry(photo.url, {
        headers: this.deps.openloom.isOwnUrl(photo.url) ? this.deps.openloom.authHeaders() : {},
      });
      etag = res.headers.get("etag") ?? etag;
      data = new Uint8Array(await res.arrayBuffer());
    }
    const base = `${slugify(title)}-${slugify(photo.fileName.replace(/\.[a-z0-9]+$/i, ""))}`;

    let detailId = existing?.detail_asset_id;
    let detailUrl = existing?.detail_url;
    if (!existing) {
      const detail = await webflow.uploadAsset(siteId, `${base}.webp`, await makeDetail(data), "image/webp");
      detailId = detail.id;
      detailUrl = detail.hostedUrl;
    }
    let cardId = existing?.card_asset_id ?? null;
    let cardUrl = existing?.card_url ?? null;
    if (needCard && !cardUrl) {
      const card = await webflow.uploadAsset(siteId, `${base}-card.webp`, await makeCard(data), "image/webp");
      cardId = card.id;
      cardUrl = card.hostedUrl;
    }
    const row: ImageRow = {
      source_url: photo.url,
      etag,
      last_modified: photo.lastModified,
      settings_version: IMAGE_SETTINGS_VERSION,
      card_asset_id: cardId,
      card_url: cardUrl,
      detail_asset_id: detailId!,
      detail_url: detailUrl!,
    };
    db.putImage(row);
    this.processed++;
    return this.toResolved(photo, row, "process");
  }

  private version(photo: SourcePhoto, etag: string | null): string {
    // ETags repeat across files uploaded together, so identity is always URL + ETag, never ETag alone.
    return `${photo.url}#${etag ?? photo.lastModified ?? ""}`;
  }

  private toResolved(photo: SourcePhoto, row: ImageRow, action: "reuse" | "process"): ResolvedPhoto {
    return {
      source: photo,
      version: this.version(photo, row.etag),
      detail: { fileId: row.detail_asset_id, url: row.detail_url },
      card: row.card_asset_id && row.card_url ? { fileId: row.card_asset_id, url: row.card_url } : null,
      action,
    };
  }
}
