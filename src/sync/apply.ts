import type { Kind, StateDb } from "../state/db.ts";
import { HttpError } from "../util/http.ts";
import { log } from "../util/log.ts";
import { uniqueSlug } from "../util/text.ts";
import type { WebflowClient, WebflowItem } from "../webflow/client.ts";
import type { Plan } from "./plan.ts";

export interface ApplyContext {
  kind: Kind;
  webflow: WebflowClient;
  collectionId: string;
  db: StateDb;
  dryRun: boolean;
  existingItems: WebflowItem[];
}

export interface ApplyResult {
  created: string[];
  updated: string[];
  removed: string[];
  restored: string[];
  drafts: { title: string; missing: string[] }[];
  failures: { title: string; error: string }[];
  published: number;
}

/** Stored in place of a content hash when an item's publish failed; never equals a real hash. */
export const PUBLISH_PENDING = "publish-pending";

/** Carry out a plan. Each item is its own step: one failure is reported and the rest go ahead. */
export async function applyPlan(p: Plan, ctx: ApplyContext): Promise<ApplyResult> {
  const { webflow, collectionId, db, dryRun, kind } = ctx;
  const result: ApplyResult = { created: [], updated: [], removed: [], restored: [], drafts: [], failures: [], published: 0 };
  const takenSlugs = new Set(ctx.existingItems.map((i) => String(i.fieldData.slug ?? "")));
  /** Webflow item ID -> Open Loom key, for items this run changed and should make live. */
  const toPublish = new Map<string, string>();
  const verb = dryRun ? "Would" : "Will";

  for (const a of p.actions) {
    const title = a.type === "remove" ? String(a.item.fieldData.name ?? a.item.id) : a.desired.title;
    try {
      switch (a.type) {
        case "unchanged":
          // First run after a lost volume: remember the hash so later runs can skip quickly.
          if (!dryRun && !db.getItem(kind, a.desired.key))
            db.putItem({ kind, source_id: a.desired.key, webflow_id: a.item.id, content_hash: a.desired.hash });
          break;

        case "create": {
          log.info(`${verb} create ${kind}`, { title, draft: a.isDraft });
          if (a.isDraft) result.drafts.push({ title, missing: a.desired.missing });
          result.created.push(title);
          if (dryRun) break;
          const fieldData = { ...a.desired.fieldData, slug: uniqueSlug(title, takenSlugs) };
          const item = await webflow.createItem(collectionId, fieldData, a.isDraft);
          db.putItem({ kind, source_id: a.desired.key, webflow_id: item.id, content_hash: a.desired.hash });
          if (!a.isDraft) toPublish.set(item.id, a.desired.key);
          break;
        }

        case "update": {
          log.info(`${verb} update ${kind}`, { title, restore: a.restore, attach: a.attach, undraft: a.undraft });
          (a.restore ? result.restored : result.updated).push(title);
          if (!a.publish) result.drafts.push({ title, missing: a.desired.missing });
          if (dryRun) break;
          await webflow.updateItem(collectionId, a.item.id, {
            fieldData: a.desired.fieldData,
            ...(a.restore ? { isArchived: false } : {}),
            ...(a.undraft ? { isDraft: false } : {}),
          });
          db.putItem({ kind, source_id: a.desired.key, webflow_id: a.item.id, content_hash: a.desired.hash });
          if (a.publish) toPublish.set(a.item.id, a.desired.key);
          break;
        }

        case "remove": {
          log.info(`${verb} switch off ${kind}`, { title });
          result.removed.push(title);
          if (dryRun) break;
          try {
            await webflow.unpublishItem(collectionId, a.item.id);
          } catch (err) {
            // Not live (already a draft or never published) is fine.
            if (!(err instanceof HttpError && (err.status === 404 || err.status === 409))) throw err;
          }
          await webflow.updateItem(collectionId, a.item.id, { isArchived: true });
          break;
        }
      }
    } catch (err) {
      log.error(`Failed on ${kind}`, { title, err: String(err) });
      result.failures.push({ title, error: String(err) });
    }
  }

  if (!dryRun && toPublish.size > 0) {
    try {
      await webflow.publishItems(collectionId, [...toPublish.keys()]);
      result.published = toPublish.size;
    } catch (err) {
      log.error(`Publishing ${kind} items failed`, { err: String(err) });
      result.failures.push({ title: `publish ${toPublish.size} ${kind} items`, error: String(err) });
      // The writes landed but aren't live. Forget their hashes so the next run updates and publishes them again.
      for (const [webflowId, key] of toPublish)
        db.putItem({ kind, source_id: key, webflow_id: webflowId, content_hash: PUBLISH_PENDING });
    }
  }
  return result;
}
