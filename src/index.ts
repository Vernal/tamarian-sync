import { loadConfig, type Config } from "./config.ts";
import { runSync } from "./run.ts";

let cfg: Config;
try {
  cfg = loadConfig(process.env, process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
}

runSync(cfg)
  .then((report) => {
    process.exitCode = report.ok ? 0 : 1;
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
