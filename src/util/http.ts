import { log } from "./log.ts";
import { sleep } from "./text.ts";

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
    public body: string,
  ) {
    super(`HTTP ${status} from ${url}: ${body.slice(0, 300)}`);
  }
}

export interface RetryOptions {
  retries?: number;
  timeoutMs?: number;
  /** Treat these statuses as success (no throw), e.g. 304 for conditional GETs. */
  okStatuses?: number[];
}

/** fetch with a timeout, retries on network errors, 429 and 5xx, honouring Retry-After. */
export async function fetchWithRetry(url: string, init: RequestInit, opts: RetryOptions = {}): Promise<Response> {
  const retries = opts.retries ?? 5;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  let attempt = 0;
  for (;;) {
    attempt++;
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt > retries) throw err;
      const wait = backoff(attempt);
      log.warn(`Network error, retrying in ${wait}ms`, { url: redact(url), err: String(err) });
      await sleep(wait);
      continue;
    }
    if (res.ok || opts.okStatuses?.includes(res.status)) return res;
    if ((res.status === 429 || res.status >= 500) && attempt <= retries) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt);
      log.warn(`HTTP ${res.status}, retrying in ${wait}ms`, { url: redact(url) });
      await res.body?.cancel();
      await sleep(wait);
      continue;
    }
    throw new HttpError(res.status, redact(url), await res.text().catch(() => ""));
  }
}

function backoff(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);
}

function redact(url: string): string {
  return url.replace(/([?&](token|key|signature|sig)=)[^&]+/gi, "$1***");
}
