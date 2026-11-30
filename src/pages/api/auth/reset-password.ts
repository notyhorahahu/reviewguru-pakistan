// POST /api/auth/reset-password — reset with a 1-hour token.
// Body: { token, newPassword }. Consumes the token (single-use),
// sets the new hash, clears the failed-login counter and destroys
// ALL sessions (every device is logged out — a reset may mean the
// account was compromised). Unknown/used/expired token -> 400.
export const prerender = false;

import type { APIRoute } from 'astro';
import { resetPasswordWithToken } from '../../../lib/auth';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import { validatePassword } from '../../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:reset:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		if (typeof body.token !== 'string' || body.token.trim().length === 0) {
			return errorJson('Reset link is missing. Use the link from your email.', 400);
		}
		const passwordCheck = validatePassword(body.newPassword);
		if (!passwordCheck.ok) return errorJson(passwordCheck.errors[0], 400);
		if (!checkCsrf(request, cookies)) return csrfError();

		const user = await resetPasswordWithToken(
			String(body.token),
			String(body.newPassword),
		);
		if (!user) {
			logWarn(
				'auth.password_reset_failed',
				apiLogFields('POST /api/auth/reset-password', requestId, {
					status: 400,
					reason: 'invalid_token',
					ipHash,
				}),
			);
			return errorJson('This reset link is invalid or has expired. Request a new one.', 400);
		}
		await safeAudit({
			actorUserId: user.id,
			action: 'auth.password_reset_completed',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'auth.password_reset_completed',
			apiLogFields('POST /api/auth/reset-password', requestId, {
				status: 200,
				userId: user.id,
				ipHash,
			}),
		);
		return json({
			ok: true,
			message: 'Your password was changed. You have been signed out everywhere — please sign in again.',
		});
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/reset-password', requestId);
	}
};
