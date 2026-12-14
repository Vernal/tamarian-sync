import { log } from "./util/log.ts";

export interface RunReport {
  mode: "dry-run" | "apply";
  startedAt: string;
  finishedAt?: string;
  ok: boolean;
  error?: string;
  sections: Record<string, unknown>;
  /** Lines that need a person: drafts, missing originals, blocked switch-offs, failures. */
  attention: string[];
}

export class Notifier {
  constructor(
    private opts: { healthcheckUrl?: string; resendKey?: string; from?: string; to?: string },
  ) {}

  async start() {
    await this.ping("/start");
  }

  async finish(report: RunReport) {
    await this.ping(report.ok ? "" : "/fail", report.ok ? summaryText(report) : `${report.error ?? "Run failed"}\n\n${log.tail(100)}`);
    if (report.attention.length > 0 || !report.ok) await this.email(report);
  }

  private async ping(suffix: string, body?: string) {
    if (!this.opts.healthcheckUrl) return;
    try {
      await fetch(this.opts.healthcheckUrl.replace(/\/+$/, "") + suffix, {
        method: "POST",
        body: body?.slice(0, 90_000),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      log.warn("Healthchecks ping failed", { err: String(err) });
    }
  }

  private async email(report: RunReport) {
    const { resendKey, from, to } = this.opts;
    if (!resendKey || !from || !to) return;
    const subject = report.ok
      ? `Tamarian sync: ${report.attention.length} item(s) need a look`
      : `Tamarian sync FAILED: ${report.error?.slice(0, 80)}`;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: to.split(",").map((s) => s.trim()), subject, text: summaryText(report) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) log.warn("Report email failed", { status: res.status, body: await res.text() });
    } catch (err) {
      log.warn("Report email failed", { err: String(err) });
    }
  }
}

export function summaryText(r: RunReport): string {
  const lines = [
    `Tamarian sync (${r.mode}) ${r.ok ? "finished" : "FAILED"} ${r.finishedAt ?? ""}`.trim(),
    r.error ? `Error: ${r.error}` : "",
    "",
    ...Object.entries(r.sections).map(([k, v]) => `${k}: ${JSON.stringify(v)}`),
  ];
  if (r.attention.length) lines.push("", "Needs a look:", ...r.attention.map((a) => `- ${a}`));
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}
