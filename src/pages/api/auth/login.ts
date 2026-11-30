// POST /api/auth/login — email + password.
// Order: rate-limit -> validate email shape (400) -> CSRF (403) ->
// lockout (429) -> lookup + dummy verify for unknown emails (always
// the same generic 401, so an attacker cannot tell whether the email
// exists) -> on success: reset counter, create session, set cookie.
// Never returns the password hash or a stack trace. Users table
// missing -> 503 "accounts are being set up".
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	createSession,
	getUserByEmail,
	hashToken,
	isLockedOut,
	recordFailedLogin,
	resetFailedLogins,
	verifyPassword,
} from '../../../lib/auth';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	getOrSetCsrfToken,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
	setSessionCookie,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { authAttemptsLimiter } from '../../../lib/rate-limit';
import { validateEmail } from '../../../lib/validation';

const GENERIC_ERROR = 'Invalid email or password.';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);

		const emailCheck = validateEmail(body.email);
		if (!emailCheck.ok) return errorJson(emailCheck.errors[0], 400);
		if (typeof body.password !== 'string' || body.password.length === 0) {
			return errorJson('Password is required.', 400);
		}
		const email = String(body.email).trim().toLowerCase();
		const password = String(body.password);

		const ipHash = clientIpHash(request);
		const limit = authAttemptsLimiter.check(
			`login:${ipHash ?? 'unknown'}:${email}`,
		);
		if (!limit.allowed) {
			logWarn(
				'auth.login_rate_limited',
				apiLogFields('POST /api/auth/login', requestId, {
					status: 429,
					emailHash: hashToken(email),
					ipHash,
				}),
			);
			return errorJson(
				'Too many sign-in attempts. Please try again in 15 minutes.',
				429,
			);
		}

		if (!checkCsrf(request, cookies)) return csrfError();

		if (await isLockedOut(email)) {
			logWarn(
				'auth.login_locked_out',
				apiLogFields('POST /api/auth/login', requestId, {
					status: 429,
					emailHash: hashToken(email),
					ipHash,
				}),
			);
			await safeAudit({
				actorUserId: null,
				action: 'login.locked_out',
				details: { emailHash: hashToken(email) },
				ipHash,
			});
			return errorJson(
				'Too many failed attempts. This account is locked for 15 minutes.',
				429,
			);
		}

		const user = await getUserByEmail(email);
		if (!user) {
			// Unknown email: run the same dummy password verify as a
			// Google-only account (same timing) and return the same
			// generic error, so the email's existence is never revealed.
			verifyPassword({ passwordHash: null }, password);
			// Failed logins log the email HASH, never the raw email.
			logWarn(
				'auth.login_failed',
				apiLogFields('POST /api/auth/login', requestId, {
					status: 401,
					emailHash: hashToken(email),
					reason: 'unknown_email',
					ipHash,
				}),
			);
			await safeAudit({
				actorUserId: null,
				action: 'login.failed',
				details: { emailHash: hashToken(email), reason: 'unknown_email' },
				ipHash,
			});
			return errorJson(GENERIC_ERROR, 401);
		}

		if (!verifyPassword(user, password)) {
			try {
				await recordFailedLogin(email);
			} catch (err) {
				logWarn(
					'auth.login_record_failed',
					apiLogFields('POST /api/auth/login', requestId, {
						userId: user.id,
					}),
					err,
				);
			}
			logWarn(
				'auth.login_failed',
				apiLogFields('POST /api/auth/login', requestId, {
					status: 401,
					userId: user.id,
					reason: 'wrong_password',
					ipHash,
				}),
			);
			await safeAudit({
				actorUserId: user.id,
				action: 'login.failed',
				entityType: 'user',
				entityId: user.id,
				ipHash,
			});
			return errorJson(GENERIC_ERROR, 401);
		}

		await resetFailedLogins(email);
		const session = await createSession(
			user.id,
			request.headers.get('user-agent'),
			ipHash,
		);
		setSessionCookie(cookies, session.token);
		getOrSetCsrfToken(cookies);
		authAttemptsLimiter.reset(`login:${ipHash ?? 'unknown'}:${email}`);

		await safeAudit({
			actorUserId: user.id,
			action: 'login.succeeded',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'auth.login_succeeded',
			apiLogFields('POST /api/auth/login', requestId, {
				status: 200,
				userId: user.id,
				ipHash,
			}),
		);

		return json({
			ok: true,
			user: {
				id: user.id,
				email: user.email,
				displayName: user.displayName,
				role: user.role,
				emailVerifiedAt: user.emailVerifiedAt,
			},
		});
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/login', requestId);
	}
};
