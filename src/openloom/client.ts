import { z } from "zod";
import { fetchWithRetry } from "../util/http.ts";

// Shapes from api-dev's swagger (/swagger/v1/swagger.json), checked Dec 14, 2026.
export const DesignSchema = z.object({
  designId: z.number().int(),
  designName: z.string().nullish(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  countryOfOrigin: z.string().nullish(),
});
export type Design = z.infer<typeof DesignSchema>;

export const DealerSchema = z.object({
  dealerWebApprovedId: z.number().int(),
  companyId: z.number().int().nullish(),
  companyAddressId: z.number().int().nullish(),
  companyName: z.string().nullish(),
  companyLocationName: z.string().nullish(),
  title: z.string().nullish(),
  formattedCity: z.string().nullish(),
  formattedState: z.string().nullish(),
  formattedPhone: z.string().nullish(),
  formattedWebsite: z.string().nullish(),
});
export type Dealer = z.infer<typeof DealerSchema>;

export const FileModelSchema = z.object({
  designName: z.string().nullish(),
  fileName: z.string().nullish(),
  fileType: z.string().nullish(),
  fileLastModifiedUtc: z.string().nullish(),
  fileSizeBytes: z.number().nullish(),
  largeFileSizeBytes: z.number().nullish(),
  largeImageUrl: z.string().nullish(),
  mediumImageUrl: z.string().nullish(),
  thumbnailImageUrl: z.string().nullish(),
  tags: z.array(z.string()).nullish(),
});
export type FileModel = z.infer<typeof FileModelSchema>;

export class OpenLoomClient {
  private base: string;
  constructor(
    baseUrl: string,
    private token: string,
  ) {
    this.base = baseUrl.replace(/\/+$/, "") + "/api/v1";
  }

  /** Ben's API wants a header literally named "Bearer"; "Authorization: Bearer" is rejected. */
  authHeaders(): Record<string, string> {
    return { Bearer: this.token, Accept: "application/json" };
  }

  /** True when a URL is served by the Open Loom API and so needs the token. */
  isOwnUrl(url: string): boolean {
    try {
      return new URL(url).host === new URL(this.base).host;
    } catch {
      return false;
    }
  }

  private async getJson<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const url = this.base + path;
    const res = await fetchWithRetry(url, { headers: this.authHeaders() }, { retries: 3 });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`Open Loom ${path} returned non-JSON: ${text.slice(0, 200)}`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`);
      throw new Error(`Open Loom ${path} failed validation: ${issues.join("; ")}`);
    }
    return parsed.data;
  }

  getDesigns(): Promise<Design[]> {
    return this.getJson("/webapproveddesigns", z.array(DesignSchema));
  }

  getDealers(): Promise<Dealer[]> {
    return this.getJson("/webapproveddealers", z.array(DealerSchema));
  }

  getDesignImages(designName: string): Promise<FileModel[]> {
    return this.getJson(`/designimages/by-design/${encodeURIComponent(designName)}/images`, z.array(FileModelSchema));
  }
}
