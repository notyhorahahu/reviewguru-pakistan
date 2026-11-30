// ReviewGuru Pakistan — rate limiting.
//
// HONEST LIMIT, READ THIS FIRST:
// Vercel serverless functions do NOT share memory. Each function
// instance has its own InMemoryRateLimiter, so this limiter is a
// best-effort PER-INSTANCE guard only: it slows a casual abuser
// hitting one warm instance, it does NOT stop a distributed attack.
// There are no accounts on this site, so there is no lockout to
// enforce — this limiter is only a per-IP throttle on the public API
// routes, and NEVER rely on it alone for anything security-critical.
// A future step (Phase 9) can swap the store for Upstash Redis or a
// DB-backed bucket if real cross-instance limiting is needed.
//
// Pure / injectable-clock design: pass `now` in tests to control time.

export interface RateLimitResult {
	allowed: boolean;
	/** Requests left in the current window (0 when blocked). */
	remaining: number;
	/** Epoch ms when the current window resets. */
	resetAt: number;
}

export interface RateLimiterOptions {
	/** Window length in milliseconds. */
	windowMs: number;
	/** Max requests allowed per key per window. */
	max: number;
	/** Clock override (tests). Defaults to Date.now. */
	now?: () => number;
}

/**
 * Fixed-window, per-key, in-memory rate limiter.
 * A key's window starts on its first request and resets `windowMs`
 * later; the counter does not slide. Simple, predictable, good
 * enough for a per-instance guard (see header note).
 */
export class InMemoryRateLimiter {
	private readonly windowMs: number;
	private readonly max: number;
	private readonly nowFn: () => number;
	private readonly hits = new Map<string, { count: number; resetAt: number }>();

	constructor(options: RateLimiterOptions) {
		if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
			throw new Error('InMemoryRateLimiter: windowMs must be > 0.');
		}
		if (!Number.isInteger(options.max) || options.max <= 0) {
			throw new Error('InMemoryRateLimiter: max must be a positive integer.');
		}
		this.windowMs = options.windowMs;
		this.max = options.max;
		this.nowFn = options.now ?? Date.now;
	}

	check(key: string): RateLimitResult {
		const now = this.nowFn();
		const entry = this.hits.get(key);
		if (!entry || now >= entry.resetAt) {
			const resetAt = now + this.windowMs;
			this.hits.set(key, { count: 1, resetAt });
			return { allowed: true, remaining: this.max - 1, resetAt };
		}
		if (entry.count >= this.max) {
			return { allowed: false, remaining: 0, resetAt: entry.resetAt };
		}
		entry.count += 1;
		return { allowed: true, remaining: this.max - entry.count, resetAt: entry.resetAt };
	}

	/** Clear one key. */
	reset(key: string): void {
		this.hits.delete(key);
	}

	/** Drop expired windows. Returns how many entries were removed. */
	cleanup(now: number = this.nowFn()): number {
		let removed = 0;
		for (const [key, entry] of this.hits) {
			if (now >= entry.resetAt) {
				this.hits.delete(key);
				removed += 1;
			}
		}
		return removed;
	}

	/** Number of keys currently tracked (diagnostics only). */
	get size(): number {
		return this.hits.size;
	}
}

export function createRateLimiter(
	windowMs: number,
	max: number,
	now?: () => number,
): InMemoryRateLimiter {
	return new InMemoryRateLimiter({ windowMs, max, now });
}

/**
 * Shared per-instance limiters. API routes should import these, NOT
 * construct a new limiter per request (a per-request limiter would
 * never see a second hit and would limit nothing).
 *
 * Key by `api:<ip-hash>` for general API traffic (100 / min).
 * Keys must use the HASHED ip (hashIp in src/lib/security.ts), never
 * the raw IP — the limiter map lives in memory and must not hold PII.
 */
export const apiLimiter = new InMemoryRateLimiter({
	windowMs: 60 * 1000,
	max: 100,
});
