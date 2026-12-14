import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  extractClientKey,
  normalizeIp,
  rateLimitResponseHeaders,
} from './rate-limit';

describe('client IP normalisation and extraction', () => {
  it('normalises IPv4, ports, IPv4-mapped IPv6, loopback, and IPv6 /64 prefixes', () => {
    expect(normalizeIp('203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIp('203.0.113.5:54321')).toBe('203.0.113.5');
    expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIp('::ffff:cb00:7105')).toBe('203.0.113.5');
    expect(normalizeIp('::1')).toBe('::1');
    expect(normalizeIp('[2001:0DB8:0001:0002:aaaa::1]:443')).toBe('2001:db8:1:2::/64');
    expect(normalizeIp('2001:db8:1:2:9999:8888:7777:6666')).toBe('2001:db8:1:2::/64');
    expect(normalizeIp('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(normalizeIp('not-an-ip')).toBeNull();
    expect(normalizeIp('')).toBeNull();
  });

  it('ignores client-spoofed left-side X-Forwarded-For entries and prefers Vercel edge headers on Vercel', () => {
    const spoofed = new Headers({
      'x-forwarded-for': '1.2.3.4, 5.6.7.8, 203.0.113.9',
      'x-real-ip': '9.9.9.9',
    });
    expect(extractClientKey(spoofed, false)).toBe('203.0.113.9');

    const vercelHeaders = new Headers({
      'x-vercel-forwarded-for': '198.51.100.7',
      'x-forwarded-for': '1.2.3.4, 203.0.113.9',
      'x-real-ip': '203.0.113.9',
    });
    expect(extractClientKey(vercelHeaders, true)).toBe('198.51.100.7');

    expect(extractClientKey(new Headers({ 'x-real-ip': '198.51.100.4' }), false)).toBe(
      '198.51.100.4',
    );
    expect(extractClientKey(new Headers({ 'x-forwarded-for': 'garbage' }), false)).toBe('local');
    expect(extractClientKey(new Headers(), false)).toBe('local');
  });
});

describe('sliding-window rate limiter', () => {
  it('enforces burst limits, returns an exact Retry-After, and never penalises rejected retries', () => {
    let now = 60_000;
    const limiter = createRateLimiter({
      burst: { limit: 4, windowMs: 10_000 },
      sustained: { limit: 100, windowMs: 600_000 },
      global: { limit: 1000, windowMs: 10_000 },
      maxClients: 100,
      now: () => now,
    });

    for (let i = 0; i < 4; i++) {
      const res = limiter.check('203.0.113.1');
      expect(res.allowed).toBe(true);
      if (res.allowed) expect(res.headers.remaining).toBe(3 - i);
    }

    const blocked = limiter.check('203.0.113.1');
    expect(blocked.allowed).toBe(false);
    if (blocked.allowed) return;
    expect(blocked.scope).toBe('client');
    expect(blocked.retryAfter).toBe(13); // 10s left in window + 2.5s decay of previous=4 to 3

    // Repeated rejected retries must not extend the retry window.
    for (let i = 0; i < 10; i++) {
      const retry = limiter.check('203.0.113.1');
      expect(retry.allowed).toBe(false);
    }

    // Waiting the advertised Retry-After succeeds cleanly.
    now += blocked.retryAfter * 1000;
    expect(limiter.check('203.0.113.1').allowed).toBe(true);
  });

  it('prevents fixed-window boundary bursts across adjacent windows', () => {
    let now = 69_000; // 1s before boundary at 70_000
    const limiter = createRateLimiter({
      burst: { limit: 4, windowMs: 10_000 },
      sustained: { limit: 100, windowMs: 600_000 },
      global: { limit: 1000, windowMs: 10_000 },
      maxClients: 100,
      now: () => now,
    });

    for (let i = 0; i < 4; i++) expect(limiter.check('203.0.113.2').allowed).toBe(true);

    // Step 1.5s into the next window: previous=4 still weighs 85% (3.4), so 4+1 > 4 is blocked.
    now = 71_500;
    expect(limiter.check('203.0.113.2').allowed).toBe(false);

    // At 72_500 (25% elapsed): previous weight is 0.75 * 4 = 3, so 3 + 1 <= 4 is allowed.
    now = 72_500;
    expect(limiter.check('203.0.113.2').allowed).toBe(true);
  });

  it('catches sustained scraping over multiple burst windows and reports the tighter window', () => {
    let now = 0;
    const limiter = createRateLimiter({
      burst: { limit: 5, windowMs: 10_000 },
      sustained: { limit: 8, windowMs: 100_000 },
      global: { limit: 1000, windowMs: 10_000 },
      maxClients: 100,
      now: () => now,
    });

    // Window 1: 5 requests
    for (let i = 0; i < 5; i++) expect(limiter.check('203.0.113.3').allowed).toBe(true);

    // Jump 20s forward (burst window fully cleared, still inside sustained window)
    now = 20_000;
    for (let i = 0; i < 3; i++) {
      const res = limiter.check('203.0.113.3');
      expect(res.allowed).toBe(true);
      if (res.allowed && i === 2) {
        expect(res.headers.limit).toBe(8);
        expect(res.headers.remaining).toBe(0);
      }
    }

    const blocked = limiter.check('203.0.113.3');
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.scope).toBe('client');
      expect(blocked.headers?.limit).toBe(8);
    }
  });

  it('applies the global safety valve across distributed IPs without leaking per-client zero headers', () => {
    const now = 60_000;
    const limiter = createRateLimiter({
      burst: { limit: 10, windowMs: 60_000 },
      sustained: { limit: 100, windowMs: 900_000 },
      global: { limit: 3, windowMs: 60_000 },
      maxClients: 100,
      now: () => now,
    });

    expect(limiter.check('198.51.100.1').allowed).toBe(true);
    expect(limiter.check('198.51.100.2').allowed).toBe(true);
    expect(limiter.check('198.51.100.3').allowed).toBe(true);

    const shed = limiter.check('198.51.100.4');
    expect(shed.allowed).toBe(false);
    if (!shed.allowed) {
      expect(shed.scope).toBe('global');
      const headers = rateLimitResponseHeaders(shed);
      expect(headers['Retry-After']).toBeDefined();
      expect(headers['X-RateLimit-Limit']).toBeUndefined();
    }
  });

  it('bounds client memory via LRU eviction without locking out new users or evicting active abusers', () => {
    const now = 60_000;
    const limiter = createRateLimiter({
      burst: { limit: 2, windowMs: 60_000 },
      sustained: { limit: 20, windowMs: 900_000 },
      global: { limit: 1000, windowMs: 60_000 },
      maxClients: 2,
      now: () => now,
    });

    // Abuser exhausts quota first (oldest entry in map).
    expect(limiter.check('203.0.113.10').allowed).toBe(true);
    expect(limiter.check('203.0.113.10').allowed).toBe(true);
    expect(limiter.check('203.0.113.10').allowed).toBe(false);

    // Benign visitor takes slot 2.
    expect(limiter.check('203.0.113.11').allowed).toBe(true);
    expect(limiter.size()).toBe(2);

    // New legitimate user arrives: benign visitor is evicted instead of locking out or unbanning abuser.
    expect(limiter.check('203.0.113.12').allowed).toBe(true);
    expect(limiter.size()).toBe(2);
    expect(limiter.check('203.0.113.10').allowed).toBe(false);
  });
});
