import type { Dealer } from "../openloom/client.ts";
import { clean, normaliseWebsite, sha256 } from "../util/text.ts";
import type { WebflowItem } from "../webflow/client.ts";
import { OUTLET_FIELDS as F } from "../webflow/fields.ts";
import type { Desired } from "./plan.ts";

export function buildDealers(dealers: Dealer[]): Desired[] {
  return dealers.map((d) => {
    const key = String(d.dealerWebApprovedId);
    const title = clean(d.title) || clean(d.companyName);
    const values: Record<string, string | undefined> = {
      [F.name]: title || undefined,
      [F.openLoomId]: key,
      [F.city]: clean(d.formattedCity) || undefined,
      [F.state]: clean(d.formattedState) || undefined,
      [F.phone]: validPhone(d.formattedPhone),
      [F.website]: normaliseWebsite(d.formattedWebsite),
      [F.websiteLabel]: websiteLabel(d.formattedWebsite),
    };
    // Empty feed values are left out, so they never clear what's in Webflow.
    const fieldData = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
    const missing = title ? [] : ["name"];
    return {
      key,
      title: title || `Dealer ${key}`,
      fieldData,
      hash: sha256(fieldData),
      complete: missing.length === 0,
      missing,
    };
  });
}

/** Webflow's Phone field rejects odd values; anything that doesn't look like a number is left out. */
export function validPhone(s: string | null | undefined): string | undefined {
  const v = clean(s);
  return /^\+?[\d\s().-]{7,20}$/.test(v) && /\d{7,}/.test(v.replace(/\D/g, "")) ? v : undefined;
}

/** The text shown for the link: the bare domain, as the site has it ("gregoryalonsoinc.com"). */
export function websiteLabel(s: string | null | undefined): string | undefined {
  const url = normaliseWebsite(s);
  if (!url) return undefined;
  const u = new URL(url);
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  return u.host.replace(/^www\./, "") + path;
}

export function dealerSameAsItem(d: Desired, item: WebflowItem): boolean {
  return Object.entries(d.fieldData).every(([k, v]) => {
    const have = item.fieldData[k];
    if (k === F.website) return normaliseWebsite(String(have ?? "")) === v;
    return clean(String(have ?? "")) === clean(String(v));
  });
}

/** Names used to suggest matches with hand-entered outlets: "Name" and "Name, City". */
export function dealerAltNames(d: Desired): string[] {
  const name = String(d.fieldData[F.name] ?? "");
  const city = String(d.fieldData[F.city] ?? "");
  return [name, city ? `${name} ${city}` : name];
}
