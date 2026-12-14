// Webflow field slugs the sync writes. Check these against the live collections before the first
// production run (`npm start -- --dry-run` prints the schema check). Anything not listed is never touched.
export const RUG_FIELDS = {
  name: "name",
  slug: "slug",
  openLoomId: "open-loom-id",
  sourceDesignName: "source-design-name",
  description: "description",
  countryOfOrigin: "country-of-origin",
  rugPhotos: "rug-photos",
  rugImageMain: "rug-image-main",
} as const;

export const OUTLET_FIELDS = {
  name: "name",
  slug: "slug",
  openLoomId: "open-loom-id",
  location: "location",
  city: "city",
  state: "state",
  phone: "phone",
  website: "website",
} as const;
