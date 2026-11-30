// ReviewGuru Pakistan — shared guard for /api/admin/* routes (Phase 6).
// Every admin API route follows the same order:
//   rate-limit -> session + role -> CSRF -> confirm flag (destructive)
//   -> parameterised query -> audit log.
// The guard returns the acting user + hashed IP; AuthErrors are mapped
// to JSON by the route's handleApiError (401 / 403). A missing users
// table (migrations not applied) surfaces as 503, never a crash.
import type { AstroCookies } from 'astro';
import {
	getCurrentUser,
	requireRole,
	type PublicUser,
	type UserRole,
} from './auth';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
} from './api-helpers';
import { apiLimiter } from './rate-limit';

export interface AdminContext {
	user: PublicUser;
	ipHash: string | null;
}

/**
 * Rate-limit + authenticate + authorise + CSRF-check an admin API
 * request. Returns the context, or a Response error to return early.
 * `roles` defaults to moderator + admin; pass ['admin'] for
 * admin-only routes.
 */
export async function adminApiGuard(
	request: Request,
	cookies: AstroCookies,
	roles: UserRole[] = ['moderator', 'admin'],
): Promise<AdminContext | Response> {
	const ipHash = clientIpHash(request);
	const limit = apiLimiter.check('api:admin:' + (ipHash ?? 'unknown'));
	if (!limit.allowed) {
		return errorJson('Too many requests. Please try again shortly.', 429);
	}
	const currentUser = await getCurrentUser(cookies);
	try {
		const user = requireRole(currentUser, ...roles);
		// GETs are reads — no CSRF check (there is no state change to
		// forge). Every POST/PUT/DELETE through this guard is checked.
		if (request.method !== 'GET' && !checkCsrf(request, cookies)) return csrfError();
		return { user, ipHash };
	} catch (err) {
		// AuthError (401/403) — rethrow so the route's handleApiError
		// maps it; never leak a stack trace.
		throw err;
	}
}

/** Destructive admin actions must send { confirm: true } in the body. */
export function requireConfirm(body: Record<string, unknown>): Response | null {
	if (body.confirm !== true) {
		return errorJson(
			'This action needs confirmation — send { "confirm": true } to proceed.',
			400,
		);
	}
	return null;
}

/** Optional free-text reason, trimmed, max 1000 chars. */
export function optionalReason(body: Record<string, unknown>): string | null {
	const raw = body.reason;
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed.slice(0, 1000) : null;
}
