import { describe, expect, it } from "vitest";
import { buildDealers, dealerSameAsItem } from "../src/sync/dealers.ts";
import { normaliseWebsite, richTextToText, sha256, textToRichText, uniqueSlug } from "../src/util/text.ts";

describe("text helpers", () => {
  it("round-trips descriptions through rich text", () => {
    const s = "Atmospheric & organic, in <surprising> shades of blue.\n\nHand-knotted in Nepal.";
    expect(textToRichText(s)).toBe("<p>Atmospheric &amp; organic, in &lt;surprising&gt; shades of blue.</p><p>Hand-knotted in Nepal.</p>");
    expect(richTextToText(textToRichText(s))).toBe(richTextToText("<p>Atmospheric &amp; organic, in &lt;surprising&gt; shades of blue.</p><p>Hand-knotted in Nepal.</p>"));
  });

  it("adds https to bare dealer domains and rejects junk", () => {
    expect(normaliseWebsite("www.example.com")).toBe("https://www.example.com/");
    expect(normaliseWebsite("http://example.com/shop")).toBe("http://example.com/shop");
    expect(normaliseWebsite("  ")).toBeUndefined();
    expect(normaliseWebsite("not a url")).toBeUndefined();
  });

  it("hashes the same data the same way regardless of key order", () => {
    expect(sha256({ a: 1, b: [2, 3] })).toBe(sha256({ b: [2, 3], a: 1 }));
  });

  it("makes unique slugs", () => {
    const taken = new Set(["acid-wash-coolridge"]);
    expect(uniqueSlug("Acid Wash Coolridge", taken)).toBe("acid-wash-coolridge-2");
    expect(uniqueSlug("Café Rug", taken)).toBe("cafe-rug");
  });
});

describe("dealers", () => {
  const dealer = {
    dealerWebApprovedId: 42,
    companyName: "Rug Co",
    title: "Rug Co Showroom",
    companyLocationName: "Design District",
    formattedCity: "Atlanta",
    formattedState: "GA",
    formattedPhone: "",
    formattedWebsite: "rugco.com",
  };

  it("leaves empty feed values out so they never clear a field", () => {
    const [d] = buildDealers([dealer]);
    expect(d!.fieldData).toEqual({
      name: "Rug Co Showroom",
      "open-loom-id": "42",
      location: "Design District",
      city: "Atlanta",
      state: "GA",
      website: "https://rugco.com/",
    });
  });

  it("falls back to company name when title is empty", () => {
    const [d] = buildDealers([{ ...dealer, title: null }]);
    expect(d!.title).toBe("Rug Co");
  });

  it("compares with Webflow ignoring website formatting", () => {
    const [d] = buildDealers([dealer]);
    const item = { id: "x", isDraft: false, isArchived: false, lastPublished: null, fieldData: { ...d!.fieldData, website: "https://rugco.com" } };
    expect(dealerSameAsItem(d!, item)).toBe(true);
    expect(dealerSameAsItem(d!, { ...item, fieldData: { ...item.fieldData, city: "Athens" } })).toBe(false);
  });
});
