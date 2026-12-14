// In-memory stand-ins for Open Loom and the Webflow Data API, enough to run the whole sync end to end.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";

export async function listen(handler: (req: IncomingMessage, res: ServerResponse, body: Buffer) => void): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => handler(req, res, Buffer.concat(chunks)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function jpeg(color: string): Promise<Buffer> {
  return sharp({ create: { width: 1200, height: 1800, channels: 3, background: color } }).jpeg().toBuffer();
}

export class FakeOpenLoom {
  designs: Record<string, unknown>[] = [];
  dealers: Record<string, unknown>[] = [];
  images = new Map<string, { fileName: string; tags: string[]; large: boolean }[]>();
  files = new Map<string, { data: Buffer; etag: string }>();
  url = "";
  server?: Server;
  fileGets = 0;

  constructor(private token: string) {}

  async start() {
    const { server, url } = await listen((req, res) => {
      if (req.headers["bearer"] !== this.token) return json(res, 401, { message: "Authentication failed" });
      const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
      if (path === "/api/v1/webapproveddesigns") return json(res, 200, this.designs);
      if (path === "/api/v1/webapproveddealers") return json(res, 200, this.dealers);
      const m = path.match(/^\/api\/v1\/designimages\/by-design\/(.+)\/images$/);
      if (m) {
        const list = this.images.get(m[1]!) ?? [];
        return json(
          res,
          200,
          list.map((f) => ({
            designName: m[1],
            fileName: f.fileName,
            fileType: "jpg",
            tags: f.tags,
            largeImageUrl: f.large ? `${this.url}/files/${f.fileName}` : null,
            mediumImageUrl: `${this.url}/files/${f.fileName}`,
          })),
        );
      }
      const fm = path.match(/^\/files\/(.+)$/);
      if (fm) {
        const file = this.files.get(fm[1]!);
        if (!file) return json(res, 404, {});
        if (req.headers["if-none-match"] === file.etag) {
          res.writeHead(304, { ETag: file.etag });
          return res.end();
        }
        this.fileGets++;
        res.writeHead(200, { "Content-Type": "image/jpeg", ETag: file.etag });
        return res.end(file.data);
      }
      json(res, 404, { path });
    });
    this.server = server;
    this.url = url;
  }
}

interface Item {
  id: string;
  isDraft: boolean;
  isArchived: boolean;
  lastPublished: string | null;
  fieldData: Record<string, unknown>;
}

export class FakeWebflow {
  collections = new Map<string, { fields: string[]; items: Item[] }>();
  writes: string[] = [];
  uploads = 0;
  /** When true, item publishes fail the way they do on a site that has never been published. */
  failPublish = false;
  url = "";
  server?: Server;
  private n = 0;

  addCollection(id: string, fields: string[]) {
    this.collections.set(id, { fields: ["name", "slug", ...fields], items: [] });
  }

  items(id: string) {
    return this.collections.get(id)!.items;
  }

  async start() {
    const { server, url } = await listen((req, res, body) => {
      const u = new URL(req.url!, "http://x");
      const path = u.pathname.replace(/^\/v2/, "");
      const method = req.method!;
      if (path.startsWith("/upload/")) {
        this.uploads++;
        res.writeHead(201);
        return res.end();
      }
      if (req.headers.authorization !== "Bearer wf-token") return json(res, 401, {});
      const data = body.length ? JSON.parse(body.toString()) : undefined;
      let m: RegExpMatchArray | null;

      if (method === "POST" && (m = path.match(/^\/sites\/([^/]+)\/assets$/))) {
        const id = `asset${++this.n}`;
        return json(res, 202, {
          id,
          hostedUrl: `https://cdn.example/${id}/${data.fileName}`,
          uploadUrl: `${this.url}/upload/${id}`,
          uploadDetails: { key: `${id}/${data.fileName}`, "Content-Type": "image/webp" },
        });
      }
      if ((m = path.match(/^\/collections\/([^/]+)$/)) && method === "GET") {
        const c = this.collections.get(m[1]!);
        return c ? json(res, 200, { id: m[1], displayName: m[1], fields: c.fields.map((slug) => ({ slug, type: "PlainText", displayName: slug })) }) : json(res, 404, {});
      }
      if ((m = path.match(/^\/collections\/([^/]+)\/items$/))) {
        const c = this.collections.get(m[1]!)!;
        if (method === "GET") {
          const offset = Number(u.searchParams.get("offset") ?? 0);
          const limit = Number(u.searchParams.get("limit") ?? 100);
          return json(res, 200, { items: c.items.slice(offset, offset + limit), pagination: { limit, offset, total: c.items.length } });
        }
        if (method === "POST") {
          this.writes.push(`create ${data.fieldData.name}`);
          const item: Item = { id: `item${++this.n}`, isDraft: data.isDraft, isArchived: data.isArchived, lastPublished: null, fieldData: data.fieldData };
          c.items.push(item);
          return json(res, 202, item);
        }
      }
      if ((m = path.match(/^\/collections\/([^/]+)\/items\/publish$/)) && method === "POST") {
        if (this.failPublish) return json(res, 409, { message: "Conflict: Conflict with server data: The site is not published.", code: "conflict" });
        const c = this.collections.get(m[1]!)!;
        for (const id of data.itemIds) {
          const item = c.items.find((i) => i.id === id)!;
          item.isDraft = false;
          item.lastPublished = new Date().toISOString();
        }
        this.writes.push(`publish ${data.itemIds.length}`);
        return json(res, 202, { publishedItemIds: data.itemIds });
      }
      if ((m = path.match(/^\/collections\/([^/]+)\/items\/([^/]+)\/live$/)) && method === "DELETE") {
        const item = this.collections.get(m[1]!)!.items.find((i) => i.id === m![2])!;
        if (!item.lastPublished) return json(res, 404, {});
        item.lastPublished = null;
        item.isDraft = true;
        this.writes.push(`unpublish ${item.fieldData.name}`);
        res.writeHead(204);
        return res.end();
      }
      if ((m = path.match(/^\/collections\/([^/]+)\/items\/([^/]+)$/)) && method === "PATCH") {
        const item = this.collections.get(m[1]!)!.items.find((i) => i.id === m![2])!;
        Object.assign(item.fieldData, data.fieldData ?? {});
        if (data.isArchived !== undefined) item.isArchived = data.isArchived;
        if (data.isDraft !== undefined) item.isDraft = data.isDraft;
        this.writes.push(`update ${item.fieldData.name}`);
        return json(res, 200, item);
      }
      json(res, 404, { method, path });
    });
    this.server = server;
    this.url = url;
  }
}
