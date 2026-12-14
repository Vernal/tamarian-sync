import type { WebflowItem } from "../webflow/client.ts";

/** One feed record, shaped for Webflow. Empty feed values are left out of fieldData so they never clear a field. */
export interface Desired {
  key: string; // Open Loom ID as a string
  title: string;
  fieldData: Record<string, unknown>;
  hash: string;
  /** Has everything a public page needs. Incomplete new records are created as drafts. */
  complete: boolean;
  missing: string[];
}

export type Action =
  | { type: "create"; desired: Desired; isDraft: boolean }
  | { type: "update"; desired: Desired; item: WebflowItem; restore: boolean; attach: boolean; undraft: boolean; publish: boolean }
  | { type: "unchanged"; desired: Desired; item: WebflowItem }
  | { type: "remove"; item: WebflowItem };

export interface Plan {
  actions: Action[];
  blockedRemovals: { items: WebflowItem[]; reason: string } | null;
  /** Webflow items with no Open Loom ID and no mapping entry: left alone, listed for a person. */
  unmatched: WebflowItem[];
  duplicates: { key: string; itemIds: string[] }[];
}

export interface PlanInput {
  desired: Desired[];
  items: WebflowItem[];
  idField: string;
  /** One-time approved map, Open Loom ID -> Webflow item ID, for items made before the sync. */
  mapping: Map<string, string>;
  storedHash: (key: string) => string | undefined;
  /** Fallback when there is no stored hash (first run, or the volume was lost). */
  sameAsItem: (desired: Desired, item: WebflowItem) => boolean;
  maxRemovalPct: number;
  allowRemovals: boolean;
  /** Plan one record only; never switches anything off. */
  onlyKey?: string;
}

export function plan(input: PlanInput): Plan {
  const { items, idField } = input;
  const byKey = new Map<string, WebflowItem>();
  const duplicates: Plan["duplicates"] = [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const mappedItemIds = new Set(input.mapping.values());

  for (const item of items) {
    const raw = item.fieldData[idField];
    const key = raw === undefined || raw === null || raw === "" ? undefined : String(raw);
    if (!key) continue;
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, item);
      continue;
    }
    const dup = duplicates.find((d) => d.key === key);
    if (dup) dup.itemIds.push(item.id);
    else duplicates.push({ key, itemIds: [seen.id, item.id] });
    // Prefer the item that isn't archived.
    if (seen.isArchived && !item.isArchived) byKey.set(key, item);
  }

  const desired = input.onlyKey ? input.desired.filter((d) => d.key === input.onlyKey) : input.desired;
  const actions: Action[] = [];
  const seenKeys = new Set<string>();

  for (const d of desired) {
    seenKeys.add(d.key);
    let item = byKey.get(d.key);
    let attach = false;
    if (!item) {
      const mappedId = input.mapping.get(d.key);
      const mapped = mappedId ? itemsById.get(mappedId) : undefined;
      if (mapped) {
        item = mapped;
        attach = true;
      }
    }
    if (!item) {
      actions.push({ type: "create", desired: d, isDraft: !d.complete });
      continue;
    }
    const restore = item.isArchived;
    const undraft = item.isDraft && d.complete;
    const willBeDraft = item.isDraft && !d.complete;
    const stored = input.storedHash(d.key);
    const same = stored !== undefined ? stored === d.hash : input.sameAsItem(d, item);
    if (same && !attach && !restore && !undraft) actions.push({ type: "unchanged", desired: d, item });
    else actions.push({ type: "update", desired: d, item, restore, attach, undraft, publish: !willBeDraft });
  }

  let blockedRemovals: Plan["blockedRemovals"] = null;
  if (!input.onlyKey) {
    const managedActive = [...byKey.entries()].filter(([, i]) => !i.isArchived);
    const removals = managedActive.filter(([k]) => !seenKeys.has(k)).map(([, i]) => i);
    if (removals.length > 0) {
      const pct = (removals.length / managedActive.length) * 100;
      let reason: string | null = null;
      if (input.desired.length === 0) reason = "the feed returned no records";
      else if (pct > input.maxRemovalPct && !input.allowRemovals)
        reason = `${removals.length} of ${managedActive.length} items (${pct.toFixed(0)}%) would be switched off, over the ${input.maxRemovalPct}% limit`;
      if (reason) blockedRemovals = { items: removals, reason };
      else for (const item of removals) actions.push({ type: "remove", item });
    }
  }

  const unmatched = items.filter((i) => {
    const raw = i.fieldData[idField];
    return (raw === undefined || raw === null || raw === "") && !mappedItemIds.has(i.id) && !i.isArchived;
  });

  return { actions, blockedRemovals, unmatched, duplicates };
}

export function summarise(p: Plan) {
  const count = (t: Action["type"]) => p.actions.filter((a) => a.type === t).length;
  return {
    create: count("create"),
    update: count("update"),
    unchanged: count("unchanged"),
    remove: count("remove"),
    blockedRemovals: p.blockedRemovals?.items.length ?? 0,
    unmatched: p.unmatched.length,
    duplicates: p.duplicates.length,
  };
}
