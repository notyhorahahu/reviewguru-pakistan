// ReviewGuru Pakistan — shared helpers for API routes + auth pages.
// (Phase 4, Worker E.) Every helper here is deliberately small so API
// routes stay thin: JSON envelope, 503-when-the-auth-tables-are-missing,
// CSRF double-submit checks, session-cookie flags, and a crash-proof
// getCurrentUser for pages (a DB failure must never break a page).

import type { AstroCookies } from 'astro';
import {
	CSRF_COOKIE_NAME,
	SESSION_COOKIE_NAME,
	SESSION_TTL_MS,
	auditLog,
	generateCsrfToken,
	getCurrentUser,
	hashIp,
	validateCsrfToken,
	type AuditLogInput,
	type PublicUser,
} from './auth';

// ---------------------------------------------------------------------------
// JSON envelope
// ---------------------------------------------------------------------------

export function json(data: Record<string, unknown>, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8' },
	});
}

export function errorJson(message: string, status: number): Response {
	return json({ ok: false, error: message }, status);
}

/** Parse a JSON request body. Returns null when the body is not JSON. */
export async function readJsonBody(
	request: Request,
): Promise<Record<string, unknown> | null> {
	try {
		const text = await request.text();
		if (!text) return {};
		const parsed: unknown = JSON.parse(text);
		if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
			return null;
		}
		return parsed as Record<string, unknown>;
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// "Accounts are being set up" — missing users table / no DATABASE_URL
// ---------------------------------------------------------------------------

/**
 * True when a DB error means the auth schema is not there yet
 * (migration 004/005 not applied) or no DATABASE_URL is configured.
 * These are deployment states, not client errors: callers must answer
 * 503 with an honest message, never a 500 stack trace and never a
 * silent fallback that pretends accounts work.
 */
export function isDbNotReadyError(err: unknown): boolean {
	if (typeof err !== 'object' || err === null) return false;
	const code = (err as { code?: unknown }).code;
	if (code === '42P01' || code === '42703') return true; // undefined table / column
	const message = (err as { message?: unknown }).message;
	if (typeof message === 'string') {
		if (message.includes('DATABASE_URL is not set')) return true;
		if (message.includes('does not exist')) return true;
	}
	return false;
}

export const DB_NOT_READY_MESSAGE =
	'Accounts are being set up — please try again shortly.';

/** Map any thrown error to a safe JSON response (no stack traces). */
export function handleApiError(err: unknown): Response {
	if (
		typeof err === 'object' &&
		err !== null &&
		'code' in err &&
		'status' in err &&
		typeof (err as { status: unknown }).status === 'number'
	) {
		const authErr = err as { code: string; status: number; message: string };
		return errorJson(authErr.message || 'Request failed.', authErr.status);
	}
	if (isDbNotReadyError(err)) {
		return errorJson(DB_NOT_READY_MESSAGE, 503);
	}
	console.error('[api] unhandled error', err);
	return errorJson('Something went wrong. Please try again.', 500);
}

/**
 * Audit-log a request without ever failing it: if the audit_logs
 * table is missing (or the DB is down) the action still succeeds and
 * the failure is only logged server-side.
 */
export async function safeAudit(input: AuditLogInput): Promise<void> {
	try {
		await auditLog(input);
	} catch (err) {
		console.error('[api] audit log failed', err);
	}
}

// ---------------------------------------------------------------------------
// Client IP (hashed, never stored raw) + rate-limit helpers
// ---------------------------------------------------------------------------

/** Best-effort client IP from the request (Vercel sets x-forwarded-for). */
export function clientIp(request: Request): string | null {
	const forwarded = request.headers.get('x-forwarded-for');
	if (forwarded) {
		const first = forwarded.split(',')[0]?.trim();
		if (first) return first;
	}
	const real = request.headers.get('x-real-ip');
	if (real) return real.trim();
	return null;
}

export function clientIpHash(request: Request): string | null {
	return hashIp(clientIp(request));
}

// ---------------------------------------------------------------------------
// CSRF — double-submit cookie (see src/lib/auth.ts)
// ---------------------------------------------------------------------------

/**
 * Get the CSRF token for this browser, setting the `rgp_csrf` cookie
 * when it does not exist yet. Pages call this in frontmatter so their
 * forms always have a token to send. The cookie is NOT httpOnly —
 * page JS must read it to send the X-CSRF-Token header.
 */
export function getOrSetCsrfToken(cookies: AstroCookies): string {
	const existing = cookies.get(CSRF_COOKIE_NAME)?.value;
	if (existing) return existing;
	const token = generateCsrfToken();
	cookies.set(CSRF_COOKIE_NAME, token, {
		path: '/',
		httpOnly: false,
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 7,
	});
	return token;
}

/** True when the submitted token matches the `rgp_csrf` cookie. */
export function checkCsrf(request: Request, cookies: AstroCookies): boolean {
	const submitted = request.headers.get('x-csrf-token');
	const stored = cookies.get(CSRF_COOKIE_NAME)?.value;
	return validateCsrfToken(submitted, stored);
}

export function csrfError(): Response {
	return errorJson('Invalid or missing CSRF token. Reload the page and try again.', 403);
}

// ---------------------------------------------------------------------------
// Session cookie
// ---------------------------------------------------------------------------

/** Set the `rgp_session` cookie after login / signup / OAuth. */
export function setSessionCookie(cookies: AstroCookies, token: string): void {
	cookies.set(SESSION_COOKIE_NAME, token, {
		path: '/',
		httpOnly: true,
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: Math.floor(SESSION_TTL_MS / 1000), // 7 days
	});
	// Rotate the CSRF token on login so a pre-login token cannot be reused.
	cookies.set(CSRF_COOKIE_NAME, generateCsrfToken(), {
		path: '/',
		httpOnly: false,
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 7,
	});
}

/** Clear the session cookie (logout). */
export function clearSessionCookie(cookies: AstroCookies): void {
	cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
}

/**
 * Current user for PAGES. Unlike getCurrentUser it never throws: a
 * missing DATABASE_URL, a missing users table, or any DB failure
 * simply means "not signed in" — the page renders logged-out instead
 * of crashing. API routes must NOT use this; they need the real
 * error so they can answer 503.
 */
export async function getCurrentUserSafe(
	cookies: AstroCookies,
): Promise<PublicUser | null> {
	try {
		return await getCurrentUser(cookies);
	} catch {
		return null;
	}
}

/** Google OAuth is only offered when the env vars exist (see oauth-google.ts). */
export function googleOAuthConfigured(): boolean {
	const id = process.env.GOOGLE_CLIENT_ID ?? import.meta.env.GOOGLE_CLIENT_ID;
	const secret =
		process.env.GOOGLE_CLIENT_SECRET ?? import.meta.env.GOOGLE_CLIENT_SECRET;
	const redirect =
		process.env.GOOGLE_REDIRECT_URI ?? import.meta.env.GOOGLE_REDIRECT_URI;
	return Boolean(id && secret && redirect);
}
