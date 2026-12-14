import { fetchWithRetry } from "../util/http.ts";
import { chunk, md5, sleep } from "../util/text.ts";

export const WEBFLOW_API = "https://api.webflow.com/v2";

export interface WebflowItem {
  id: string;
  isDraft: boolean;
  isArchived: boolean;
  lastPublished: string | null;
  fieldData: Record<string, unknown> & { name?: string; slug?: string };
}

export interface ImageRef {
  fileId: string;
  url: string;
  alt?: string;
}

export interface UploadedAsset {
  id: string;
  hostedUrl: string;
}

/** Thin Webflow Data API v2 client: paced under the plan's per-minute limit, retries 429/5xx. */
export class WebflowClient {
  private minGapMs: number;
  private nextSlot = 0;

  constructor(
    private token: string,
    requestsPerMinute: number,
    private api: string = WEBFLOW_API,
  ) {
    this.minGapMs = Math.ceil(60_000 / requestsPerMinute);
  }

  private async pace() {
    const now = Date.now();
    const wait = this.nextSlot - now;
    this.nextSlot = Math.max(now, this.nextSlot) + this.minGapMs;
    if (wait > 0) await sleep(wait);
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    await this.pace();
    const res = await fetchWithRetry(this.api + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async listItems(collectionId: string): Promise<WebflowItem[]> {
    const items: WebflowItem[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await this.call<{ items: WebflowItem[]; pagination: { total: number } }>(
        "GET",
        `/collections/${collectionId}/items?limit=100&offset=${offset}`,
      );
      items.push(...page.items);
      if (items.length >= page.pagination.total || page.items.length === 0) break;
    }
    return items;
  }

  async getCollection(collectionId: string): Promise<{ id: string; displayName: string; fields: { slug: string; type: string; displayName: string }[] }> {
    return this.call("GET", `/collections/${collectionId}`);
  }

  async createItem(collectionId: string, fieldData: Record<string, unknown>, isDraft: boolean): Promise<WebflowItem> {
    return this.call("POST", `/collections/${collectionId}/items`, { isArchived: false, isDraft, fieldData });
  }

  async updateItem(
    collectionId: string,
    itemId: string,
    patch: { fieldData?: Record<string, unknown>; isDraft?: boolean; isArchived?: boolean },
  ): Promise<WebflowItem> {
    return this.call("PATCH", `/collections/${collectionId}/items/${itemId}`, { fieldData: {}, ...patch });
  }

  /** Publish only these items; never the whole site. */
  async publishItems(collectionId: string, itemIds: string[]): Promise<void> {
    for (const ids of chunk(itemIds, 100)) {
      await this.call("POST", `/collections/${collectionId}/items/publish`, { itemIds: ids });
    }
  }

  async unpublishItem(collectionId: string, itemId: string): Promise<void> {
    await this.call("DELETE", `/collections/${collectionId}/items/${itemId}/live`);
  }

  /** Two-step asset upload: create metadata in Webflow, then post the file to the S3 URL it returns. */
  async uploadAsset(siteId: string, fileName: string, data: Uint8Array, contentType: string): Promise<UploadedAsset> {
    const meta = await this.call<{
      id: string;
      hostedUrl: string;
      uploadUrl: string;
      uploadDetails: Record<string, string>;
    }>("POST", `/sites/${siteId}/assets`, { fileName, fileHash: md5(data) });

    const form = new FormData();
    for (const [k, v] of Object.entries(meta.uploadDetails)) form.append(k, v);
    form.append("file", new Blob([Buffer.from(data)], { type: contentType }), fileName);
    await fetchWithRetry(meta.uploadUrl, { method: "POST", body: form }, { retries: 3 });
    return { id: meta.id, hostedUrl: meta.hostedUrl };
  }
}
