// Webflow field slugs the sync writes, mapped to the existing Tamarian site's collections
// (Rug Images and Dealers, as cloned into "Tamarian 2026 Dev" on Dec 14, 2026).
// Each run checks these exist before reading anything else. Anything not listed is never touched:
// Material, Collection, Look Book and Rug Image 2 on rugs; nothing else on dealers.
export const RUG_FIELDS = {
  name: "name", // "Design Name"
  slug: "slug",
  openLoomId: "open-loom-id",
  sourceDesignName: "source-design-name",
  description: "rug-description", // plain text, multi-line
  countryOfOrigin: "country-of-origin",
  rugPhotos: "rug-photos", // multi-image, viewer order
  rugImageMain: "rug-image", // "Rug Image Main": gallery card
} as const;

export const OUTLET_FIELDS = {
  name: "name",
  slug: "slug",
  openLoomId: "open-loom-id",
  city: "city",
  state: "state",
  phone: "phone-number", // Webflow Phone field
  website: "url", // Link
  websiteLabel: "friendly-url", // display text, the bare domain
} as const;
