import { isIP } from 'node:net';

export type RateLimitWindow = {
  /** Maximum allowed requests within the sliding window. */
  limit: number;
  /** Window duration in milliseconds. */
  windowMs: number;
};

export type RateLimiterConfig = {
  /** Short per-client burst window. */
  burst: RateLimitWindow;
  /** Longer per-client sustained window to stop slow-and-steady scraping. */
  sustained: RateLimitWindow;
  /** Process-wide safety valve across all clients. */
  global: RateLimitWindow;
  /** Upper bound on tracked client keys in memory. */
  maxClients: number;
  /** Clock function (injectable for deterministic tests). */
  now?: () => number;
};

export type RateLimitHeaders = {
  limit: number;
  remaining: number;
  /** Unix timestamp in seconds when the reported window resets or opens a slot. */
  reset: number;
};

export type RateLimitDecision =
  | {
      allowed: true;
      headers: RateLimitHeaders;
    }
  | {
      allowed: false;
      scope: 'client' | 'global';
      retryAfter: number;
      message: string;
      headers: RateLimitHeaders | null;
    };

/**
 * Permissive defaults tuned so normal users (including shared venue Wi-Fi / CGNAT
 * and rapid setlist creation) never hit limits while stopping blatant scraping and floods.
 */
export const DEFAULT_RATE_LIMIT_CONFIG: Omit<RateLimiterConfig, 'now'> = {
  burst: { limit: 120, windowMs: 60_000 },
  sustained: { limit: 600, windowMs: 15 * 60_000 },
  global: { limit: 1200, windowMs: 60_000 },
  maxClients: 10_000,
};

type WindowCounter = {
  windowStart: number;
  previous: number;
  current: number;
};

type ClientState = {
  burst: WindowCounter;
  sustained: WindowCounter;
  lastSeen: number;
};

type WindowSnapshot = {
  windowStart: number;
  previous: number;
  current: number;
  elapsed: number;
};

type WindowEval = {
  allowed: boolean;
  snapshot: WindowSnapshot;
  /** Remaining slots if this request is committed (0 when blocked). */
  remainingAfter: number;
  /** Wait time in ms until a slot opens (0 when allowed). */
  waitMs: number;
};

function snapshotWindow(
  counter: WindowCounter | undefined,
  windowMs: number,
  now: number,
): WindowSnapshot {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const elapsed = now - windowStart;
  if (!counter || windowStart - counter.windowStart >= 2 * windowMs) {
    return { windowStart, previous: 0, current: 0, elapsed };
  }
  if (counter.windowStart < windowStart) {
    return { windowStart, previous: counter.current, current: 0, elapsed };
  }
  return {
    windowStart,
    previous: counter.previous,
    current: counter.current,
    elapsed,
  };
}

function evaluateWindow(
  counter: WindowCounter | undefined,
  rule: RateLimitWindow,
  now: number,
): WindowEval {
  const snapshot = snapshotWindow(counter, rule.windowMs, now);
  const { previous, current, elapsed } = snapshot;
  const { limit, windowMs } = rule;

  // Integer sliding-window check: previous * (windowMs - elapsed) / windowMs + current + 1 <= limit
  const prevWeight = windowMs - elapsed;
  const weightedAfter = previous * prevWeight + (current + 1) * windowMs;
  const limitScaled = limit * windowMs;

  if (weightedAfter <= limitScaled) {
    const remainingAfter = Math.max(0, Math.floor((limitScaled - weightedAfter) / windowMs));
    return { allowed: true, snapshot, remainingAfter, waitMs: 0 };
  }

  let waitMs: number;
  if (current < limit) {
    // Previous window's decayed count is what puts us over; wait until it decays enough.
    const allowedPrevScaled = (limit - 1 - current) * windowMs;
    waitMs = Math.ceil((previous * prevWeight - allowedPrevScaled) / previous);
  } else {
    // Current window alone is at/above limit; wait until next window decays current to limit - 1.
    const nextWindowWait = Math.ceil(((current - limit + 1) * windowMs) / current);
    waitMs = prevWeight + nextWindowWait;
  }

  return {
    allowed: false,
    snapshot,
    remainingAfter: 0,
    waitMs: Math.max(1, waitMs),
  };
}

function commitSnapshot(snapshot: WindowSnapshot): WindowCounter {
  return {
    windowStart: snapshot.windowStart,
    previous: snapshot.previous,
    current: snapshot.current + 1,
  };
}

function expandIpv6(address: string): number[] | null {
  let input = address.toLowerCase();
  // Convert embedded IPv4 suffix (e.g. ::ffff:192.0.2.128) into two 16-bit hex groups.
  const lastColon = input.lastIndexOf(':');
  if (lastColon !== -1 && input.slice(lastColon + 1).includes('.')) {
    const octets = input
      .slice(lastColon + 1)
      .split('.')
      .map((part) => Number(part));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    input = `${input.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = input.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;

  const groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;

  const parsed = groups.map((group) => parseInt(group, 16));
  if (parsed.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return parsed;
}

/**
 * Validate and normalise a client IP address.
 * - Strips optional ports, brackets, and IPv6 zone IDs.
 * - Unwraps IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) to plain IPv4.
 * - Aggregates non-loopback IPv6 addresses to their /64 prefix to prevent trivial
 *   interface-ID rotation while preserving isolation between subscribers.
 */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value || value.length > 100) return null;

  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value);
  if (bracketed) {
    value = bracketed[1];
  } else {
    const ipv4Port = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value);
    if (ipv4Port) value = ipv4Port[1];
  }

  const zoneIndex = value.indexOf('%');
  if (zoneIndex !== -1) value = value.slice(0, zoneIndex);

  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return null;

  const groups = expandIpv6(value);
  if (!groups) return null;

  // IPv4-mapped IPv6 (::ffff:0:0/96)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
  }

  // Loopback (::1)
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) {
    return '::1';
  }

  // Group IPv6 clients by /64 network prefix.
  return `${groups[0].toString(16)}:${groups[1].toString(16)}:${groups[2].toString(16)}:${groups[3].toString(16)}::/64`;
}

function rightmostCsvValue(header: string | null): string | null {
  if (!header) return null;
  const parts = header.split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const trimmed = parts[i].trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/**
 * Extract a client rate-limit key from proxy headers.
 * - On Vercel (`VERCEL=1`), prefer `x-vercel-forwarded-for`, which Vercel's edge overwrites,
 *   then `x-real-ip`, then the rightmost entry of `x-forwarded-for`.
 * - Behind a generic reverse proxy, prefer the rightmost entry of `x-forwarded-for` (where
 *   appending proxies record the peer IP, preventing client-side header spoofing on the left),
 *   then `x-real-ip`.
 * - Falls back to `'local'` when no valid forwarded IP is present (e.g. local dev/tests).
 */
export function extractClientKey(headers: Headers, isVercel = process.env.VERCEL === '1'): string {
  const candidates = isVercel
    ? [
        rightmostCsvValue(headers.get('x-vercel-forwarded-for')),
        headers.get('x-real-ip'),
        rightmostCsvValue(headers.get('x-forwarded-for')),
      ]
    : [rightmostCsvValue(headers.get('x-forwarded-for')), headers.get('x-real-ip')];

  for (const candidate of candidates) {
    const normalized = normalizeIp(candidate);
    if (normalized) return normalized;
  }
  return 'local';
}

export function rateLimitResponseHeaders(decision: RateLimitDecision): Record<string, string> {
  const result: Record<string, string> = {};
  if (decision.headers) {
    result['X-RateLimit-Limit'] = String(decision.headers.limit);
    result['X-RateLimit-Remaining'] = String(decision.headers.remaining);
    result['X-RateLimit-Reset'] = String(decision.headers.reset);
  }
  if (!decision.allowed) {
    result['Retry-After'] = String(decision.retryAfter);
  }
  return result;
}

export type RateLimiter = {
  check(clientKey: string): RateLimitDecision;
  reset(): void;
  size(): number;
};

export function createRateLimiter(overrides: Partial<RateLimiterConfig> = {}): RateLimiter {
  const config: RateLimiterConfig = {
    burst: overrides.burst ?? DEFAULT_RATE_LIMIT_CONFIG.burst,
    sustained: overrides.sustained ?? DEFAULT_RATE_LIMIT_CONFIG.sustained,
    global: overrides.global ?? DEFAULT_RATE_LIMIT_CONFIG.global,
    maxClients: overrides.maxClients ?? DEFAULT_RATE_LIMIT_CONFIG.maxClients,
    now: overrides.now,
  };
  const getNow = () => (config.now ? config.now() : Date.now());
  const clients = new Map<string, ClientState>();
  let globalCounter: WindowCounter | undefined;

  const expiryMs = 2 * Math.max(config.burst.windowMs, config.sustained.windowMs);

  function evictIfNeeded(now: number) {
    if (clients.size < config.maxClients) return;

    // 1. Remove fully expired entries first (Map is maintained in lastSeen order).
    for (const [key, entry] of clients) {
      if (now - entry.lastSeen >= expiryMs) {
        clients.delete(key);
      } else {
        break;
      }
    }
    if (clients.size < config.maxClients) return;

    // 2. Evict the oldest (LRU) entry that is not currently throttled, preserving active blocks.
    for (const [key, entry] of clients) {
      const burstBlocked = !evaluateWindow(entry.burst, config.burst, now).allowed;
      const sustainedBlocked = !evaluateWindow(entry.sustained, config.sustained, now).allowed;
      if (!burstBlocked && !sustainedBlocked) {
        clients.delete(key);
        return;
      }
    }

    // 3. Last resort: evict the oldest entry so memory remains strictly bounded.
    const oldest = clients.keys().next().value;
    if (oldest !== undefined) clients.delete(oldest);
  }

  return {
    check(clientKey: string): RateLimitDecision {
      const now = getNow();
      const existing = clients.get(clientKey);

      const burstEval = evaluateWindow(existing?.burst, config.burst, now);
      const sustainedEval = evaluateWindow(existing?.sustained, config.sustained, now);
      const globalEval = evaluateWindow(globalCounter, config.global, now);

      // Evaluate all tiers before committing any counter, so rejected retries never consume quota.
      if (!burstEval.allowed || !sustainedEval.allowed) {
        // Refresh LRU recency for blocked clients so they are not evicted while actively spamming.
        if (existing) {
          existing.lastSeen = now;
          clients.delete(clientKey);
          clients.set(clientKey, existing);
        }

        const useSustained =
          !sustainedEval.allowed && (burstEval.allowed || sustainedEval.waitMs >= burstEval.waitMs);
        const winningEval = useSustained ? sustainedEval : burstEval;
        const winningRule = useSustained ? config.sustained : config.burst;
        const retryAfter = Math.max(1, Math.ceil(winningEval.waitMs / 1000));

        return {
          allowed: false,
          scope: 'client',
          retryAfter,
          message: 'Too many requests. Please slow down.',
          headers: {
            limit: winningRule.limit,
            remaining: 0,
            reset: Math.ceil((now + winningEval.waitMs) / 1000),
          },
        };
      }

      if (!globalEval.allowed) {
        const retryAfter = Math.max(1, Math.ceil(globalEval.waitMs / 1000));
        return {
          allowed: false,
          scope: 'global',
          retryAfter,
          message: 'The music service is busy. Please try again shortly.',
          headers: null,
        };
      }

      if (!existing) {
        evictIfNeeded(now);
      } else {
        clients.delete(clientKey);
      }

      clients.set(clientKey, {
        burst: commitSnapshot(burstEval.snapshot),
        sustained: commitSnapshot(sustainedEval.snapshot),
        lastSeen: now,
      });
      globalCounter = commitSnapshot(globalEval.snapshot);

      const reportSustained = sustainedEval.remainingAfter < burstEval.remainingAfter;
      const reportedEval = reportSustained ? sustainedEval : burstEval;
      const reportedRule = reportSustained ? config.sustained : config.burst;

      return {
        allowed: true,
        headers: {
          limit: reportedRule.limit,
          remaining: reportedEval.remainingAfter,
          reset: Math.ceil((reportedEval.snapshot.windowStart + reportedRule.windowMs) / 1000),
        },
      };
    },
    reset() {
      clients.clear();
      globalCounter = undefined;
    },
    size() {
      return clients.size;
    },
  };
}

const globalRateLimit = globalThis as typeof globalThis & {
  drumcharterMusicRateLimiter?: RateLimiter;
};

const defaultLimiter: RateLimiter = (globalRateLimit.drumcharterMusicRateLimiter ??=
  createRateLimiter());

export function checkMusicApiRateLimit(headers: Headers): RateLimitDecision {
  return defaultLimiter.check(extractClientKey(headers));
}

export function resetMusicApiRateLimit(): void {
  defaultLimiter.reset();
}
