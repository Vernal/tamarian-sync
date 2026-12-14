import sharp, { type ResizeOptions } from "sharp";

// Raise this whenever the sizes or quality below change: the next run then redoes every photo.
export const IMAGE_SETTINGS_VERSION = 1;

export const CARD = { width: 800, quality: 80 } as const;
export const DETAIL = { longEdge: 2000, quality: 82 } as const;
// Webflow refuses images over 4 MB; stay clear of it.
const MAX_BYTES = 3.5 * 1024 * 1024;
const MIN_QUALITY = 50;

async function toWebp(input: Uint8Array, resize: ResizeOptions, quality: number): Promise<Uint8Array> {
  for (let q = quality; ; q -= 8) {
    const out = await sharp(input, { failOn: "error" })
      .rotate() // respect EXIF orientation
      .resize({ ...resize, withoutEnlargement: true })
      .webp({ quality: Math.max(q, MIN_QUALITY), effort: 5 })
      .toBuffer();
    if (out.byteLength <= MAX_BYTES || q <= MIN_QUALITY) return new Uint8Array(out);
  }
}

export function makeCard(input: Uint8Array): Promise<Uint8Array> {
  return toWebp(input, { width: CARD.width }, CARD.quality);
}

export function makeDetail(input: Uint8Array): Promise<Uint8Array> {
  return toWebp(input, { width: DETAIL.longEdge, height: DETAIL.longEdge, fit: "inside" }, DETAIL.quality);
}
