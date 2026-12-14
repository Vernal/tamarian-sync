import type { Config } from "./config.ts";
import { ImagePipeline } from "./images/pipeline.ts";
import { OpenLoomClient } from "./openloom/client.ts";
import { Notifier, summaryText, type RunReport } from "./report.ts";
import { StateDb, type Kind } from "./state/db.ts";
import { applyPlan, type ApplyResult } from "./sync/apply.ts";
import { dealerAltNames, buildDealers, dealerSameAsItem } from "./sync/dealers.ts";
import { buildDesigns, designSameAsItem, fetchDesigns } from "./sync/designs.ts";
import { loadMapping, writeMappingDraft } from "./sync/mapping.ts";
import { plan, summarise, type Desired, type Plan } from "./sync/plan.ts";
import { log } from "./util/log.ts";
import { WebflowClient, type WebflowItem } from "./webflow/client.ts";
import { OUTLET_FIELDS, RUG_FIELDS } from "./webflow/fields.ts";

async function checkSchema(webflow: WebflowClient, collectionId: string, fields: Record<string, string>, label: string) {
  const col = await webflow.getCollection(collectionId);
  const have = new Set(col.fields.map((f) => f.slug));
  const missing = Object.values(fields).filter((s) => !have.has(s));
  if (missing.length) throw new Error(`${label} collection is missing fields: ${missing.join(", ")}`);
}

function attentionFrom(kind: string, p: Plan, r: ApplyResult): string[] {
  const out: string[] = [];
  if (p.blockedRemovals)
    out.push(`${kind}: switch-offs held back because ${p.blockedRemovals.reason}. Rerun with --allow-removals once checked: ${p.blockedRemovals.items.map((i) => i.fieldData.name).join(", ")}`);
  for (const d of r.drafts) out.push(`${kind}: "${d.title}" kept as a draft, missing ${d.missing.join(", ")}`);
  for (const f of r.failures) out.push(`${kind}: "${f.title}" failed: ${f.error}`);
  if (p.duplicates.length) out.push(`${kind}: ${p.duplicates.length} Open Loom ID(s) on more than one Webflow item: ${p.duplicates.map((d) => d.key).join(", ")}`);
  if (p.unmatched.length) out.push(`${kind}: ${p.unmatched.length} Webflow item(s) not linked to Open Loom (left alone): ${p.unmatched.slice(0, 10).map((i) => i.fieldData.name).join(", ")}${p.unmatched.length > 10 ? ", ..." : ""}`);
  return out;
}

async function syncCollection(opts: {
  kind: Kind;
  label: string;
  cfg: Config;
  webflow: WebflowClient;
  db: StateDb;
  collectionId: string;
  idField: string;
  desired: Desired[];
  items: WebflowItem[];
  sameAsItem: (d: Desired, i: WebflowItem) => boolean;
  altNames: (d: Desired) => string[];
  report: RunReport;
}) {
  const { kind, label, cfg, db } = opts;
  const mapping = loadMapping(`mapping/initial-${label}.csv`);
  const p = plan({
    desired: opts.desired,
    items: opts.items,
    idField: opts.idField,
    mapping,
    storedHash: (key) => db.getItem(kind, key)?.content_hash,
    sameAsItem: opts.sameAsItem,
    maxRemovalPct: cfg.MAX_REMOVAL_PCT,
    allowRemovals: cfg.flags.allowRemovals,
    onlyKey: cfg.flags.id,
  });
  log.info(`${label} plan`, summarise(p));
  if (cfg.flags.writeMappingDraft) {
    const newOnes = p.actions.filter((a) => a.type === "create").map((a) => (a as { desired: Desired }).desired);
    const path = `reports/mapping-draft-${label}.csv`;
    writeMappingDraft(path, newOnes, p.unmatched, opts.altNames);
    log.info(`Wrote ${path} for review`);
  }
  const result = await applyPlan(p, {
    kind,
    webflow: opts.webflow,
    collectionId: opts.collectionId,
    db,
    dryRun: cfg.flags.dryRun,
    existingItems: opts.items,
  });
  opts.report.sections[label] = { ...summarise(p), published: result.published, failures: result.failures.length };
  opts.report.attention.push(...attentionFrom(label, p, result));
  return result;
}

export async function runSync(cfg: Config, opts: { webflowApi?: string } = {}): Promise<RunReport> {
  const mode = cfg.flags.dryRun ? "dry-run" : "apply";
  const notifier = new Notifier({
    healthcheckUrl: cfg.flags.dryRun ? undefined : cfg.HEALTHCHECK_URL,
    resendKey: cfg.RESEND_API_KEY,
    from: cfg.REPORT_EMAIL_FROM,
    to: cfg.REPORT_EMAIL_TO,
  });
  const report: RunReport = { mode, startedAt: new Date().toISOString(), ok: false, sections: {}, attention: [] };
  const db = new StateDb(cfg.STATE_DB_PATH);
  const runId = db.startRun(mode);
  await notifier.start();
  log.info(`Run ${runId} starting`, { mode, flags: cfg.flags });

  try {
    const openloom = new OpenLoomClient(cfg.OPENLOOM_BASE_URL, cfg.OPENLOOM_TOKEN);
    const webflow = new WebflowClient(cfg.WEBFLOW_TOKEN, cfg.WEBFLOW_RPM, opts.webflowApi);
    const doDesigns = cfg.flags.only !== "dealers";
    const doDealers = cfg.flags.only !== "designs";

    // 1. Read everything first. Any failure here ends the run with nothing written.
    if (doDesigns) await checkSchema(webflow, cfg.WEBFLOW_RUGS_COLLECTION_ID, RUG_FIELDS, "Rugs");
    if (doDealers) await checkSchema(webflow, cfg.WEBFLOW_OUTLETS_COLLECTION_ID, OUTLET_FIELDS, "Outlets");
    const designInputs = doDesigns ? await fetchDesigns(openloom, cfg.flags.id) : [];
    const dealers = doDealers ? await openloom.getDealers() : [];
    const rugItems = doDesigns ? await webflow.listItems(cfg.WEBFLOW_RUGS_COLLECTION_ID) : [];
    const outletItems = doDealers ? await webflow.listItems(cfg.WEBFLOW_OUTLETS_COLLECTION_ID) : [];
    log.info("Fetched", { designs: designInputs.length, dealers: dealers.length, rugItems: rugItems.length, outletItems: outletItems.length });

    // 2. Designs: photos, then plan and write.
    if (doDesigns) {
      const pipeline = new ImagePipeline({
        openloom,
        webflow,
        db,
        siteId: cfg.WEBFLOW_SITE_ID,
        dryRun: cfg.flags.dryRun,
        reprocess: cfg.flags.reprocessImages,
      });
      const built = await buildDesigns(designInputs, pipeline, cfg.flags.id);
      await syncCollection({
        kind: "design",
        label: "designs",
        cfg,
        webflow,
        db,
        collectionId: cfg.WEBFLOW_RUGS_COLLECTION_ID,
        idField: RUG_FIELDS.openLoomId,
        desired: built.desired,
        items: rugItems,
        sameAsItem: designSameAsItem(built.photosByKey),
        altNames: (d) => [d.title, String(d.fieldData[RUG_FIELDS.sourceDesignName] ?? "")],
        report,
      });
      report.sections.photos = { processed: pipeline.processed, reused: pipeline.reused, failed: pipeline.failed.length };
      for (const f of pipeline.failed) report.attention.push(`photo failed: ${f.url}: ${f.error}`);
      for (const m of built.missingOriginals)
        report.attention.push(`missing originals: "${m.title}" has ${m.count} of ${m.of} photos without a large original (for Ben and Geoff)`);
    }

    // 3. Dealers.
    if (doDealers) {
      await syncCollection({
        kind: "dealer",
        label: "dealers",
        cfg,
        webflow,
        db,
        collectionId: cfg.WEBFLOW_OUTLETS_COLLECTION_ID,
        idField: OUTLET_FIELDS.openLoomId,
        desired: buildDealers(dealers),
        items: outletItems,
        sameAsItem: dealerSameAsItem,
        altNames: dealerAltNames,
        report,
      });
    }

    const failures = Object.values(report.sections).reduce<number>(
      (n, s) => n + ((s as { failures?: number }).failures ?? 0),
      0,
    );
    report.ok = failures === 0;
    if (!report.ok) report.error = `${failures} item(s) failed to write`;
  } catch (err) {
    report.ok = false;
    report.error = err instanceof Error ? err.message : String(err);
    log.error("Run failed", { err: report.error });
  }

  report.finishedAt = new Date().toISOString();
  db.finishRun(runId, report.ok ? "ok" : "failed", report);
  db.close();
  console.log("\n" + summaryText(report));
  await notifier.finish(report);
  return report;
}

