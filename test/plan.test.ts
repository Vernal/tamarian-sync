import { describe, expect, it } from "vitest";
import { plan, type Desired, type PlanInput } from "../src/sync/plan.ts";
import type { WebflowItem } from "../src/webflow/client.ts";

const item = (id: string, olId: string | undefined, extra: Partial<WebflowItem> = {}): WebflowItem => ({
  id,
  isDraft: false,
  isArchived: false,
  lastPublished: "2026-12-01T00:00:00Z",
  fieldData: { name: `Item ${id}`, slug: id, ...(olId ? { "open-loom-id": olId } : {}) },
  ...extra,
});
const want = (key: string, hash = `h${key}`, complete = true): Desired => ({
  key,
  title: `Design ${key}`,
  fieldData: { name: `Design ${key}`, "open-loom-id": key },
  hash,
  complete,
  missing: complete ? [] : ["photos"],
});
const base = (over: Partial<PlanInput>): PlanInput => ({
  desired: [],
  items: [],
  idField: "open-loom-id",
  mapping: new Map(),
  storedHash: () => undefined,
  sameAsItem: () => false,
  maxRemovalPct: 20,
  allowRemovals: false,
  ...over,
});
const types = (p: ReturnType<typeof plan>) => p.actions.map((a) => a.type);

describe("plan", () => {
  it("creates new records and drafts incomplete ones", () => {
    const p = plan(base({ desired: [want("1"), want("2", "x", false)] }));
    expect(p.actions).toMatchObject([
      { type: "create", isDraft: false },
      { type: "create", isDraft: true },
    ]);
  });

  it("skips records whose stored hash matches", () => {
    const p = plan(base({ desired: [want("1")], items: [item("a", "1")], storedHash: () => "h1" }));
    expect(types(p)).toEqual(["unchanged"]);
  });

  it("falls back to comparing with Webflow when no hash is stored", () => {
    const p = plan(base({ desired: [want("1")], items: [item("a", "1")], sameAsItem: () => true }));
    expect(types(p)).toEqual(["unchanged"]);
  });

  it("updates on a hash change and publishes", () => {
    const p = plan(base({ desired: [want("1", "new")], items: [item("a", "1")], storedHash: () => "old" }));
    expect(p.actions[0]).toMatchObject({ type: "update", publish: true, restore: false });
  });

  it("matches on Open Loom ID, so a rename keeps the same item", () => {
    const renamed = { ...want("1"), title: "New name" };
    const p = plan(base({ desired: [renamed], items: [item("a", "1")] }));
    expect(p.actions[0]).toMatchObject({ type: "update", item: { id: "a" } });
  });

  it("attaches legacy items through the approved mapping", () => {
    const p = plan(base({ desired: [want("1")], items: [item("legacy", undefined)], mapping: new Map([["1", "legacy"]]) }));
    expect(p.actions[0]).toMatchObject({ type: "update", attach: true, item: { id: "legacy" } });
    expect(p.unmatched).toEqual([]);
  });

  it("lists legacy items with no ID or mapping as unmatched and leaves them alone", () => {
    const p = plan(base({ desired: [want("1")], items: [item("legacy", undefined)] }));
    expect(types(p)).toEqual(["create"]);
    expect(p.unmatched.map((i) => i.id)).toEqual(["legacy"]);
  });

  it("switches off records missing from the feed", () => {
    const items = ["1", "2", "3", "4", "5", "6"].map((k) => item(`i${k}`, k));
    const p = plan(base({ desired: ["1", "2", "3", "4", "5"].map((k) => want(k)), items, storedHash: (k) => `h${k}` }));
    expect(p.actions.filter((a) => a.type === "remove").map((a) => (a.type === "remove" ? a.item.id : ""))).toEqual(["i6"]);
    expect(p.blockedRemovals).toBeNull();
  });

  it("holds back switch-offs above the limit", () => {
    const items = ["1", "2", "3", "4"].map((k) => item(`i${k}`, k));
    const p = plan(base({ desired: [want("1"), want("2")], items }));
    expect(types(p)).not.toContain("remove");
    expect(p.blockedRemovals?.items).toHaveLength(2);
  });

  it("lets a person override the limit", () => {
    const items = ["1", "2", "3", "4"].map((k) => item(`i${k}`, k));
    const p = plan(base({ desired: [want("1"), want("2")], items, allowRemovals: true }));
    expect(types(p).filter((t) => t === "remove")).toHaveLength(2);
  });

  it("never switches everything off on an empty feed, even with the override", () => {
    const p = plan(base({ desired: [], items: [item("a", "1")], allowRemovals: true }));
    expect(p.actions).toEqual([]);
    expect(p.blockedRemovals?.reason).toMatch(/no records/);
  });

  it("restores an archived item when its record returns", () => {
    const p = plan(base({ desired: [want("1")], items: [item("a", "1", { isArchived: true, isDraft: true })], storedHash: () => "h1" }));
    expect(p.actions[0]).toMatchObject({ type: "update", restore: true, undraft: true, publish: true });
  });

  it("publishes a draft once its content is complete", () => {
    const p = plan(base({ desired: [want("1")], items: [item("a", "1", { isDraft: true })], storedHash: () => "h1" }));
    expect(p.actions[0]).toMatchObject({ type: "update", undraft: true, publish: true });
  });

  it("keeps an incomplete draft as a draft", () => {
    const p = plan(base({ desired: [want("1", "new", false)], items: [item("a", "1", { isDraft: true })] }));
    expect(p.actions[0]).toMatchObject({ type: "update", undraft: false, publish: false });
  });

  it("does not count archived items toward removals", () => {
    const p = plan(base({ desired: [want("1")], items: [item("a", "1"), item("b", "2", { isArchived: true })], storedHash: () => "h1" }));
    expect(types(p)).toEqual(["unchanged"]);
  });

  it("with --id, plans one record and never switches anything off", () => {
    const p = plan(base({ desired: [want("1"), want("2")], items: [item("a", "1"), item("b", "9")], onlyKey: "2" }));
    expect(types(p)).toEqual(["create"]);
    expect(p.blockedRemovals).toBeNull();
  });

  it("reports duplicate IDs and prefers the live item", () => {
    const p = plan(base({ desired: [want("1")], items: [item("old", "1", { isArchived: true }), item("new", "1")] }));
    expect(p.duplicates).toEqual([{ key: "1", itemIds: ["old", "new"] }]);
    expect(p.actions[0]).toMatchObject({ item: { id: "new" } });
  });
});
