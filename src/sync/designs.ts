import type { Design, FileModel, OpenLoomClient } from "../openloom/client.ts";
import { mainPhotoIndex, orderPhotos } from "../images/order.ts";
import type { ImagePipeline, ResolvedPhoto } from "../images/pipeline.ts";
import { clean, sha256 } from "../util/text.ts";
import type { WebflowItem } from "../webflow/client.ts";
import { RUG_FIELDS as F } from "../webflow/fields.ts";
import type { Desired } from "./plan.ts";

export interface DesignInput {
  design: Design;
  files: FileModel[];
}

export interface DesignBuild {
  desired: Desired[];
  /** Photos as resolved this run, by Open Loom ID, for the equality fallback. */
  photosByKey: Map<string, ResolvedPhoto[]>;
  missingOriginals: { title: string; count: number; of: number }[];
}

/** Fetch phase: the designs feed and every design's image list. Any error here fails the run before writing. */
export async function fetchDesigns(openloom: OpenLoomClient, onlyKey?: string): Promise<DesignInput[]> {
  const designs = await openloom.getDesigns();
  const out: DesignInput[] = [];
  for (const design of designs) {
    const name = clean(design.designName);
    const wanted = !onlyKey || String(design.designId) === onlyKey;
    const files = wanted && name ? await openloom.getDesignImages(name) : [];
    out.push({ design, files });
  }
  return out;
}

export async function buildDesigns(inputs: DesignInput[], pipeline: ImagePipeline, onlyKey?: string): Promise<DesignBuild> {
  const desired: Desired[] = [];
  const photosByKey = new Map<string, ResolvedPhoto[]>();
  const missingOriginals: DesignBuild["missingOriginals"] = [];

  for (const { design, files } of inputs) {
    const key = String(design.designId);
    const title = clean(design.title) || clean(design.designName);
    const designName = clean(design.designName);
    // The site's Description is a multi-line plain-text field: keep paragraph breaks, tidy the rest.
    const description = (design.description ?? "")
      .replace(/\r\n?/g, "\n")
      .split(/\n\s*\n/)
      .map((p) => clean(p))
      .filter(Boolean)
      .join("\n\n");
    const country = clean(design.countryOfOrigin);
    const sources = orderPhotos(files);
    const mainIndex = mainPhotoIndex(sources);
    // --id runs resolve photos for that one design only; others still count as present in the feed.
    const photos = !onlyKey || key === onlyKey ? await pipeline.resolve(title, sources, mainIndex) : [];
    photosByKey.set(key, photos);

    const withoutOriginal = sources.filter((p) => !p.hasOriginal).length;
    if (withoutOriginal > 0) missingOriginals.push({ title, count: withoutOriginal, of: sources.length });

    const fieldData: Record<string, unknown> = { [F.name]: title, [F.openLoomId]: key };
    if (designName) fieldData[F.sourceDesignName] = designName;
    if (description) fieldData[F.description] = description;
    if (country) fieldData[F.countryOfOrigin] = country;
    const ready = photos.filter((p) => p.detail);
    if (ready.length > 0 && ready.length === photos.length) {
      fieldData[F.rugPhotos] = ready.map((p, i) => ({ ...p.detail!, alt: `${title} rug, photo ${i + 1}` }));
      const card = ready.find((p) => p.source === sources[mainIndex])?.card ?? null;
      if (card) fieldData[F.rugImageMain] = { ...card, alt: `${title} rug` };
    }

    const missing: string[] = [];
    if (!title) missing.push("title");
    if (!description) missing.push("description");
    if (sources.length === 0) missing.push("photos");

    desired.push({
      key,
      title: title || `Design ${key}`,
      fieldData,
      hash: sha256({
        title,
        designName,
        description,
        main: mainIndex,
        country,
        photos: photos.map((p) => p.version),
      }),
      complete: missing.length === 0,
      missing,
    });
  }
  return { desired, photosByKey, missingOriginals };
}

/** Equality fallback when no hash is stored: compare what Webflow holds with what the feed says. */
export function designSameAsItem(photosByKey: Map<string, ResolvedPhoto[]>) {
  return (d: Desired, item: WebflowItem): boolean => {
    const fd = item.fieldData;
    const want = d.fieldData;
    const text = (v: unknown) => clean(typeof v === "string" ? v : "");
    if (text(fd[F.name]) !== text(want[F.name])) return false;
    if (text(fd[F.openLoomId]) !== text(want[F.openLoomId])) return false;
    if (F.sourceDesignName in want && text(fd[F.sourceDesignName]) !== text(want[F.sourceDesignName])) return false;
    if (F.countryOfOrigin in want && text(fd[F.countryOfOrigin]) !== text(want[F.countryOfOrigin])) return false;
    if (F.description in want && text(fd[F.description]) !== text(want[F.description])) return false;
    const photos = photosByKey.get(d.key) ?? [];
    if (photos.some((p) => p.action === "process")) return false;
    if (F.rugPhotos in want) {
      const have = Array.isArray(fd[F.rugPhotos]) ? (fd[F.rugPhotos] as { fileId?: string }[]).map((p) => p.fileId) : [];
      const wantIds = (want[F.rugPhotos] as { fileId: string }[]).map((p) => p.fileId);
      if (have.join() !== wantIds.join()) return false;
    }
    return true;
  };
}
