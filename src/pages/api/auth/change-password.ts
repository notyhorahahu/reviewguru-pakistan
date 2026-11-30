// POST /api/auth/change-password — signed-in users only.
// Body: { currentPassword, newPassword }. Verifies the current
// password, sets the new hash, destroys ALL sessions and issues a
// fresh one (so the user stays signed in on this device only).
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	createSession,
	destroyAllSessionsForUser,
	getCurrentUser,
	getUserById,
	hashPassword,
	requireAuth,
	verifyPassword,
} from '../../../lib/auth';
import { query } from '../../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
	setSessionCookie,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import { validatePassword } from '../../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:change-password:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		// Auth first: no session -> 401 (never 500, never 200).
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		if (typeof body.currentPassword !== 'string' || body.currentPassword.length === 0) {
			return errorJson('Current password is required.', 400);
		}
		const passwordCheck = validatePassword(body.newPassword);
		if (!passwordCheck.ok) return errorJson(passwordCheck.errors[0], 400);

		const full = await getUserById(user.id);
		if (!full || !verifyPassword(full, String(body.currentPassword))) {
			logWarn(
				'auth.password_change_failed',
				apiLogFields('POST /api/auth/change-password', requestId, {
					status: 400,
					userId: user.id,
					reason: 'wrong_current_password',
					ipHash,
				}),
			);
			return errorJson('Current password is incorrect.', 400);
		}

		await query('UPDATE users SET password_hash = $2 WHERE id = $1', [
			user.id,
			hashPassword(String(body.newPassword)),
		]);
		await destroyAllSessionsForUser(user.id);
		const session = await createSession(
			user.id,
			request.headers.get('user-agent'),
			ipHash,
		);
		setSessionCookie(cookies, session.token);

		await safeAudit({
			actorUserId: user.id,
			action: 'auth.password_changed',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'auth.password_changed',
			apiLogFields('POST /api/auth/change-password', requestId, {
				status: 200,
				userId: user.id,
				ipHash,
			}),
		);
		return json({
			ok: true,
			message: 'Your password was changed. You have been signed out on your other devices.',
		});
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/change-password', requestId);
	}
};
