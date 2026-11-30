// POST /api/auth/verify-email — verify with a token (single-use, 24h).
// Body: { token }. Marks the email verified. Unknown/used/expired
// token -> 400. (The /verify-email page does the same check as a GET;
// this endpoint is the API form of it.)
export const prerender = false;

import type { APIRoute } from 'astro';
import { verifyEmailToken } from '../../../lib/auth';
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

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:verify:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		if (typeof body.token !== 'string' || body.token.trim().length === 0) {
			return errorJson('Verification link is missing a token.', 400);
		}
		if (!checkCsrf(request, cookies)) return csrfError();

		const user = await verifyEmailToken(String(body.token));
		if (!user) {
			logWarn(
				'auth.email_verify_failed',
				apiLogFields('POST /api/auth/verify-email', requestId, {
					status: 400,
					reason: 'invalid_token',
					ipHash,
				}),
			);
			return errorJson('This verification link is invalid or has expired.', 400);
		}
		await safeAudit({
			actorUserId: user.id,
			action: 'auth.email_verified',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'auth.email_verified',
			apiLogFields('POST /api/auth/verify-email', requestId, {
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
		return handleApiError(err, 'POST /api/auth/verify-email', requestId);
	}
};
