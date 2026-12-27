export interface GeminiRetryOptions {
  maxRetries?: number;
  backoffMs?: readonly number[];
  jitterRatio?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const DEFAULT_BACKOFF_MS = [3_000, 6_000, 12_000, 24_000, 40_000] as const;
const MAX_RETRY_DELAY_MS = 120_000;

function readStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as { status?: unknown; statusCode?: unknown; code?: unknown; response?: { status?: unknown } };
  const candidate = Number(value.status ?? value.statusCode ?? value.response?.status);
  return Number.isFinite(candidate) && candidate >= 100 && candidate <= 599 ? candidate : null;
}

function readHeader(error: unknown, name: string): string | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as { headers?: Headers | Record<string, unknown>; response?: { headers?: Headers | Record<string, unknown> } };
  const headers = value.headers ?? value.response?.headers;
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
  const record = headers as Record<string, unknown>;
  const found = Object.entries(record).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return found && found[1] != null ? String(found[1]) : null;
}

function isRetryable(error: unknown): boolean {
  const status = readStatus(error);
  if (status !== null) return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
  const message = error instanceof Error ? error.message : String(error);
  return /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|fetch failed|socket hang up/i.test(message);
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(1_000, seconds * 1_000));
  }
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  const delta = date - now;
  return delta > 0 ? Math.min(MAX_RETRY_DELAY_MS, Math.max(1_000, delta)) : null;
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  options: GeminiRetryOptions = {}
): Promise<T> {
  const schedule = options.backoffMs ?? DEFAULT_BACKOFF_MS;
  const maxRetries = Math.max(0, options.maxRetries ?? schedule.length);
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  for (let retry = 0; ; retry += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryable(error) || retry >= maxRetries) throw error;

      const retryAfter = parseRetryAfter(readHeader(error, 'retry-after'), now());
      const base = schedule[Math.min(retry, schedule.length - 1)] ?? schedule[schedule.length - 1] ?? 40_000;
      const jitterCap = retryAfter === null ? Math.floor(base * (options.jitterRatio ?? 0.25)) : Math.min(2_000, Math.floor(retryAfter * 0.1));
      const jitter = Math.floor(Math.max(0, Math.min(0.999999, random())) * Math.max(0, jitterCap));
      const delay = Math.min(MAX_RETRY_DELAY_MS, (retryAfter ?? base) + jitter);
      console.warn(`[Gemini] Temporary provider failure; retry ${retry + 1}/${maxRetries} in ${delay}ms.`);
      await sleep(delay);
    }
  }
}
