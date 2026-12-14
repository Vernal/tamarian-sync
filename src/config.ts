import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const EnvSchema = z.object({
  OPENLOOM_BASE_URL: z.string().url(),
  OPENLOOM_TOKEN: z.string().min(1),
  WEBFLOW_TOKEN: z.string().min(1),
  WEBFLOW_SITE_ID: z.string().min(1),
  WEBFLOW_RUGS_COLLECTION_ID: z.string().min(1),
  WEBFLOW_OUTLETS_COLLECTION_ID: z.string().min(1),
  WEBFLOW_RPM: z.coerce.number().int().min(1).max(120).default(50),
  STATE_DB_PATH: z.string().default("./data/sync.db"),
  SYNC_MODE: z.enum(["dry-run", "apply"]).default("dry-run"),
  MAX_REMOVAL_PCT: z.coerce.number().min(0).max(100).default(20),
  HEALTHCHECK_URL: optionalString,
  RESEND_API_KEY: optionalString,
  REPORT_EMAIL_FROM: optionalString,
  REPORT_EMAIL_TO: optionalString,
});

export type Env = z.infer<typeof EnvSchema>;

export interface Flags {
  dryRun: boolean;
  only?: "designs" | "dealers";
  id?: string;
  reprocessImages: boolean;
  allowRemovals: boolean;
  writeMappingDraft: boolean;
}

export interface Config extends Env {
  flags: Flags;
}

export function parseFlags(argv: string[]): Partial<Flags> {
  const flags: Partial<Flags> = {};
  for (const arg of argv) {
    if (arg === "--dry-run") flags.dryRun = true;
    else if (arg === "--apply") flags.dryRun = false;
    else if (arg === "--reprocess-images") flags.reprocessImages = true;
    else if (arg === "--allow-removals") flags.allowRemovals = true;
    else if (arg === "--write-mapping-draft") flags.writeMappingDraft = true;
    else if (arg.startsWith("--only=")) {
      const v = arg.slice("--only=".length);
      if (v !== "designs" && v !== "dealers") throw new Error(`--only must be designs or dealers, got ${v}`);
      flags.only = v;
    } else if (arg.startsWith("--id=")) flags.id = arg.slice("--id=".length);
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return flags;
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: string[]): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Bad environment: ${problems}`);
  }
  const f = parseFlags(argv);
  return {
    ...parsed.data,
    flags: {
      dryRun: f.dryRun ?? parsed.data.SYNC_MODE !== "apply",
      only: f.only,
      id: f.id,
      reprocessImages: f.reprocessImages ?? false,
      allowRemovals: f.allowRemovals ?? false,
      writeMappingDraft: f.writeMappingDraft ?? false,
    },
  };
}
