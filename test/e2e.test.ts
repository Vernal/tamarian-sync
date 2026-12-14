import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { runSync } from "../src/run.ts";
import { FakeOpenLoom, FakeWebflow, jpeg } from "./fakes.ts";

const RUGS = "rugs";
const OUTLETS = "outlets";
const ol = new FakeOpenLoom("ol-token");
const wf = new FakeWebflow();
let dir: string;

function cfg(extra: string[] = [], db = join(dir, "sync.db")) {
  const c = loadConfig(
    {
      OPENLOOM_BASE_URL: ol.url,
      OPENLOOM_TOKEN: "ol-token",
      WEBFLOW_TOKEN: "wf-token",
      WEBFLOW_SITE_ID: "site1",
      WEBFLOW_RUGS_COLLECTION_ID: RUGS,
      WEBFLOW_OUTLETS_COLLECTION_ID: OUTLETS,
      STATE_DB_PATH: db,
      SYNC_MODE: "apply",
    },
    extra,
  );
  c.WEBFLOW_RPM = 1_000_000; // no pacing in tests
  return c;
}
const run = (extra: string[] = [], db?: string) => runSync(cfg(extra, db), { webflowApi: wf.url });
const rug = (name: string) => wf.items(RUGS).find((i) => i.fieldData.name === name)!;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "tsync-"));
  await ol.start();
  await wf.start();
  wf.addCollection(RUGS, ["open-loom-id", "source-design-name", "rug-description", "country-of-origin", "rug-photos", "rug-image", "material", "rug-image-2"]);
  wf.addCollection(OUTLETS, ["open-loom-id", "city", "state", "phone-number", "url", "friendly-url"]);

  ol.designs = [
    { designId: 1, designName: "Acid Wash Coolridge", title: "Acid Wash TK Coolridge", description: "Blue and   organic.\r\n\r\nHand-knotted.", countryOfOrigin: "Nepal" },
    { designId: 2, designName: "Portal Natural", title: "Portal Natural", description: "Quiet.", countryOfOrigin: "India" },
  ];
  ol.images.set("Acid Wash Coolridge", [
    { fileName: "awc-room.jpg", tags: ["roomshot"], large: true },
    { fileName: "awc-main.jpg", tags: [], large: false },
  ]);
  ol.files.set("awc-main.jpg", { data: await jpeg("#224488"), etag: '"t1"' });
  ol.files.set("awc-room.jpg", { data: await jpeg("#886644"), etag: '"t1"' });
  ol.dealers = [
    { dealerWebApprovedId: 10, companyName: "Rug Co", title: "Rug Co", formattedCity: "Atlanta", formattedState: "GA", formattedWebsite: "rugco.com" },
    { dealerWebApprovedId: 11, companyName: "Loom House", title: "Loom House", formattedCity: "Austin", formattedState: "TX" },
  ];
}, 30_000);

afterAll(() => {
  ol.server?.close();
  wf.server?.close();
});

describe("end to end", () => {
  it("first run creates everything, drafts the design with no photos", async () => {
    const r = await run();
    expect(r.ok).toBe(true);
    expect(wf.items(RUGS)).toHaveLength(2);
    expect(wf.items(OUTLETS)).toHaveLength(2);

    const acid = rug("Acid Wash TK Coolridge");
    expect(acid.isDraft).toBe(false);
    expect(acid.fieldData.slug).toBe("acid-wash-tk-coolridge");
    expect(acid.fieldData["open-loom-id"]).toBe("1");
    expect(acid.fieldData["rug-description"]).toBe("Blue and organic.\n\nHand-knotted.");
    const photos = acid.fieldData["rug-photos"] as { url: string }[];
    expect(photos.map((p) => p.url)).toEqual([expect.stringContaining("awc-main.webp"), expect.stringContaining("awc-room.webp")]);
    // The gallery image is the room shot, as the site's help text asks.
    expect((acid.fieldData["rug-image"] as { url: string }).url).toContain("awc-room-card.webp");
    expect(wf.uploads).toBe(3); // two details + one card

    expect(rug("Portal Natural").isDraft).toBe(true);
    expect(r.attention.join("\n")).toMatch(/Portal Natural" kept as a draft, missing photos/);
    expect(r.attention.join("\n")).toMatch(/missing originals: "Acid Wash TK Coolridge" has 1 of 2/);
    expect(wf.items(OUTLETS).find((i) => i.fieldData.name === "Rug Co")!.fieldData).toMatchObject({
      url: "https://rugco.com/",
      "friendly-url": "rugco.com",
    });
  });

  it("a second run with nothing new writes nothing", async () => {
    wf.writes = [];
    const uploads = wf.uploads;
    const gets = ol.fileGets;
    const r = await run();
    expect(r.ok).toBe(true);
    expect(wf.writes).toEqual([]);
    expect(wf.uploads).toBe(uploads);
    expect(ol.fileGets).toBe(gets); // every photo answered 304
  });

  it("dry run reports changes but writes nothing", async () => {
    ol.designs[1]!.description = "Quiet, now longer.";
    wf.writes = [];
    const r = await run(["--dry-run"]);
    expect(r.sections.designs).toMatchObject({ update: 1 });
    expect(wf.writes).toEqual([]);
  });

  it("an edit and a replaced photo update one item and redo one photo", async () => {
    ol.files.set("awc-room.jpg", { data: await jpeg("#2244aa"), etag: '"t2"' });
    wf.writes = [];
    const uploads = wf.uploads;
    const r = await run();
    expect(r.ok).toBe(true);
    expect(wf.writes.filter((w) => w.startsWith("update")).sort()).toEqual(["update Acid Wash TK Coolridge", "update Portal Natural"]);
    expect(wf.uploads - uploads).toBe(2); // new detail + new card for the main photo
    expect(rug("Portal Natural").fieldData["rug-description"]).toBe("Quiet, now longer.");
  });

  it("a rename keeps the same item and URL", async () => {
    const before = rug("Acid Wash TK Coolridge");
    ol.designs[0]!.title = "Acid Wash Coolridge Blue";
    await run();
    const after = rug("Acid Wash Coolridge Blue");
    expect(after.id).toBe(before.id);
    expect(after.fieldData.slug).toBe("acid-wash-tk-coolridge");
  });

  it("an empty feed value never clears a field", async () => {
    ol.designs[0]!.countryOfOrigin = "";
    await run();
    expect(rug("Acid Wash Coolridge Blue").fieldData["country-of-origin"]).toBe("Nepal");
  });

  it("holds back a large switch-off, then applies it when a person allows", async () => {
    ol.dealers = ol.dealers.slice(0, 1);
    let r = await run(["--only=dealers"]);
    expect(r.attention.join("\n")).toMatch(/switch-offs held back/);
    expect(wf.items(OUTLETS).find((i) => i.fieldData.name === "Loom House")!.isArchived).toBe(false);

    r = await run(["--only=dealers", "--allow-removals"]);
    const gone = wf.items(OUTLETS).find((i) => i.fieldData.name === "Loom House")!;
    expect(gone).toMatchObject({ isArchived: true, isDraft: true, lastPublished: null });
  });

  it("a returning record comes back on the same item", async () => {
    ol.dealers.push({ dealerWebApprovedId: 11, companyName: "Loom House", title: "Loom House", formattedCity: "Austin", formattedState: "TX" });
    await run(["--only=dealers"]);
    const back = wf.items(OUTLETS).filter((i) => i.fieldData.name === "Loom House");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ isArchived: false, isDraft: false });
  });

  it("losing the volume does not create duplicates", async () => {
    wf.writes = [];
    const r = await run([], join(dir, "fresh.db"));
    expect(r.ok).toBe(true);
    expect(wf.writes.filter((w) => w.startsWith("create"))).toEqual([]);
    expect(wf.items(RUGS)).toHaveLength(2);
    expect(wf.items(OUTLETS)).toHaveLength(2);
  });

  it("a failed publish is retried on the next run", async () => {
    ol.dealers.push({ dealerWebApprovedId: 12, companyName: "Weave Works", title: "Weave Works", formattedCity: "Denver", formattedState: "CO" });
    wf.failPublish = true;
    const first = await run(["--only=dealers"]);
    expect(first.ok).toBe(false);
    expect(first.attention.join("\n")).toMatch(/publish 1 dealer items" failed/);
    const weave = () => wf.items(OUTLETS).find((i) => i.fieldData.name === "Weave Works")!;
    expect(weave().lastPublished).toBeNull();

    wf.failPublish = false;
    wf.writes = [];
    const second = await run(["--only=dealers"]);
    expect(second.ok).toBe(true);
    expect(wf.writes.filter((w) => w.startsWith("create"))).toEqual([]);
    expect(wf.writes).toContain("publish 1");
    expect(weave().lastPublished).not.toBeNull();

    wf.writes = [];
    expect((await run(["--only=dealers"])).ok).toBe(true);
    expect(wf.writes).toEqual([]);
    ol.dealers.pop();
  });

  it("a feed error fails the run before anything is written", async () => {
    const saved = ol.designs;
    ol.designs = [{ designId: "not-a-number" } as never];
    wf.writes = [];
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/failed validation/);
    expect(wf.writes).toEqual([]);
    ol.designs = saved;
  });
});
