import type { FileModel } from "../openloom/client.ts";

// Photo order on the rug page. The feed has no order field, so: the untagged (default) photo first,
// then by tag in this order, then by file name. Needs Ryan's or Ben's OK.
const TAG_RANK: Record<string, number> = {
  default: 0,
  angle: 1,
  angled: 1,
  detail: 2,
  back: 3,
  ripple: 4,
  room: 6,
  roomshot: 7,
};
const OTHER_TAG_RANK = 5;
const IMAGE_TYPES = /^(\.?)(jpe?g|png|webp|tiff?)$/i;

export interface SourcePhoto {
  fileName: string;
  /** The URL we download: the large original when there is one, otherwise the medium image. */
  url: string;
  hasOriginal: boolean;
  lastModified: string | null;
  tags: string[];
}

export function rankOf(tags: string[]): number {
  if (tags.length === 0) return 0;
  return Math.min(...tags.map((t) => TAG_RANK[t.trim().toLowerCase()] ?? OTHER_TAG_RANK));
}

export function orderPhotos(files: FileModel[]): SourcePhoto[] {
  const photos: SourcePhoto[] = [];
  for (const f of files) {
    const url = f.largeImageUrl || f.mediumImageUrl;
    if (!url) continue;
    const type = f.fileType ?? f.fileName?.split(".").pop() ?? "";
    if (type && !IMAGE_TYPES.test(type)) continue;
    photos.push({
      fileName: f.fileName ?? url.split("/").pop() ?? url,
      url,
      hasOriginal: Boolean(f.largeImageUrl),
      lastModified: f.fileLastModifiedUtc ?? null,
      tags: (f.tags ?? []).filter((t) => t.trim() !== ""),
    });
  }
  return photos.sort(
    (a, b) => rankOf(a.tags) - rankOf(b.tags) || a.fileName.localeCompare(b.fileName, "en", { numeric: true }),
  );
}

const IN_SITU = new Set(["roomshot", "room"]);

/**
 * Which photo becomes the gallery card ("Rug Image Main"). The site's own help text asks for an
 * in situ photo when one exists, so: the first room shot, otherwise the first photo.
 */
export function mainPhotoIndex(photos: SourcePhoto[]): number {
  const i = photos.findIndex((p) => p.tags.some((t) => IN_SITU.has(t.trim().toLowerCase())));
  return i === -1 ? 0 : i;
}
