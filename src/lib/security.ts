// ReviewGuru Pakistan — pure crypto helpers (no DB, no accounts).
//
// Moved here from the deleted src/lib/auth.ts when login/register/
// admin were removed (30 Nov 2026, same-to-same with ReviewGuru.lk):
// the site has no user accounts, but CSRF double-submit tokens, OAuth
// state tokens and hashed client IPs are still needed by the public
// write paths (review submit, helpful votes, reports, claims) and by
// the middleware rate limiter. Everything in this file is pure —
// nothing here touches the database or creates a session.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Name of the CSRF double-submit cookie (readable by page JS). */
export const CSRF_COOKIE_NAME = 'rgp_csrf';

/**
 * Anonymous-vote cookies (no accounts on this site): `rgp_voter` is a
 * stable per-browser id (httpOnly), `rgp_votes` is the browser's map
 * of review id -> vote. Shared by the helpful + report APIs.
 */
export const VOTER_COOKIE_NAME = 'rgp_voter';
export const VOTES_COOKIE_NAME = 'rgp_votes';

/** 32 random bytes, base64url. The raw token — handle like a password. */
export function generateToken(): string {
	return randomBytes(32).toString('base64url');
}

/** SHA-256 hex of a token. This is what is stored/compared. */
export function hashToken(token: string): string {
	return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * SHA-256 hex of an IP address. Pass the result (never the raw IP)
 * to logging / rate-limit code. Returns null for a missing IP.
 */
export function hashIp(ip: string | null | undefined): string | null {
	if (!ip || ip.trim().length === 0) return null;
	return createHash('sha256').update(ip.trim(), 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// CSRF — double-submit cookie pattern (small, self-contained)
// ---------------------------------------------------------------------------

/**
 * Generate a CSRF token. The API route sets it as the `rgp_csrf`
 * cookie (NOT httpOnly — the page script must read it) AND embeds
 * the same value in the form / fetch header; validateCsrfToken
 * compares the two.
 */
export function generateCsrfToken(): string {
	return randomBytes(32).toString('base64url');
}

/**
 * Constant-time comparison of the submitted token against the token
 * stored in the cookie. False for missing, empty, or length-mismatched
 * values (timingSafeEqual throws on unequal lengths — check first).
 */
export function validateCsrfToken(
	submitted: string | null | undefined,
	stored: string | null | undefined,
): boolean {
	if (!submitted || !stored) return false;
	const a = Buffer.from(submitted, 'utf8');
	const b = Buffer.from(stored, 'utf8');
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Anonymous helpful votes — `rgp_votes` cookie parsing
// ---------------------------------------------------------------------------

/**
 * Parse the `rgp_votes` cookie into a map of review id -> vote (1
 * only). Garbage -> empty map, never throws. Used by the helpful API
 * and by the biz page (to paint already-voted buttons).
 */
export function readVotesCookie(value: string | null | undefined): Map<number, number> {
	const votes = new Map<number, number>();
	try {
		if (!value) return votes;
		const parsed: unknown = JSON.parse(decodeURIComponent(value));
		if (typeof parsed === 'object' && parsed !== null) {
			for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
				const id = Number(k);
				if (Number.isInteger(id) && id > 0 && v === 1) votes.set(id, 1);
			}
		}
	} catch {
		// Corrupt cookie — start fresh.
	}
	return votes;
}
