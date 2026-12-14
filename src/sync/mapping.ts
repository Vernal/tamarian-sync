import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { WebflowItem } from "../webflow/client.ts";
import type { Desired } from "./plan.ts";

// mapping/initial-<kind>.csv: open_loom_id,webflow_item_id[,notes...]
// Approved once by Ryan, used only for Webflow items made before the sync existed.
export function loadMapping(path: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!existsSync(path)) return map;
  const lines = readFileSync(path, "utf8").split(/\r?\n/).slice(1);
  for (const line of lines) {
    const [olId, itemId] = parseCsvLine(line);
    if (olId && itemId) map.set(olId.trim(), itemId.trim());
  }
  return map;
}

/** Suggest matches between unmatched Webflow items and new feed records, by normalised name, for a person to approve. */
export function writeMappingDraft(
  path: string,
  desired: Desired[],
  unmatched: WebflowItem[],
  altNames: (d: Desired) => string[],
) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const byName = new Map<string, WebflowItem>();
  for (const item of unmatched) byName.set(norm(String(item.fieldData.name ?? "")), item);
  const rows = [["open_loom_id", "webflow_item_id", "feed_name", "webflow_name", "match"]];
  const used = new Set<string>();
  for (const d of desired) {
    const hit = altNames(d)
      .map((n) => byName.get(norm(n)))
      .find((i) => i && !used.has(i.id));
    if (hit) used.add(hit.id);
    rows.push([d.key, hit?.id ?? "", d.title, String(hit?.fieldData.name ?? ""), hit ? "name" : "none"]);
  }
  for (const item of unmatched)
    if (!used.has(item.id)) rows.push(["", item.id, "", String(item.fieldData.name ?? ""), "webflow only"]);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n");
}

function csvCell(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") out.push(cur), (cur = "");
    else cur += c;
  }
  out.push(cur);
  return out;
}
