// POST /api/auth/delete-account-request — signed-in users only.
// Records a delete-account REQUEST (sets users.deletion_requested_at
// + an audit row). This does NOT delete anything: actual deletion is
// an admin action (Phase 6). The page says so honestly. Idempotent:
// requesting twice just keeps the first request time.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getCurrentUser, requireAuth } from '../../../lib/auth';
import { query } from '../../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	safeAudit,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:delete-request:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		await query(
			`UPDATE users
			 SET deletion_requested_at = COALESCE(deletion_requested_at, now())
			 WHERE id = $1`,
			[user.id],
		);
		await safeAudit({
			actorUserId: user.id,
			action: 'account.delete_requested',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'account.delete_requested',
			apiLogFields('POST /api/auth/delete-account-request', requestId, {
				status: 200,
				userId: user.id,
				ipHash,
			}),
		);
		return json({
			ok: true,
			message:
				'Your delete request was recorded. An admin will review it and delete your account — your reviews stay visible unless an admin removes them, and nothing is deleted automatically.',
		});
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/delete-account-request', requestId);
	}
};
