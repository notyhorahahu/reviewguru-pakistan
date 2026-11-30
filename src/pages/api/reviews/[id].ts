// /api/reviews/[id] — PUT edit, DELETE soft-delete.
// PUT: owner only (WHERE id AND user_id in the same query — IDOR
// protection). Editing sends the review back to 'pending' for
// re-moderation. Other users -> 403, missing review -> 404.
// DELETE: owner or moderator/admin. SOFT-delete only: status='hidden',
// the row is never hard-deleted. Audit-logged.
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
	readJsonBody,
	safeAudit,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import {
	validateReviewBody,
	validateReviewTitle,
} from '../../../lib/validation';

function parseId(id: string | undefined): number | null {
	if (!id) return null;
	const n = Number(id);
	return Number.isInteger(n) && n > 0 ? n : null;
}

export const PUT: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:review-put:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		const reviewId = parseId(params.id);
		if (reviewId === null) return errorJson('Invalid review id.', 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const rating = Number(body.rating);
		if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
			return errorJson('Rating must be a whole number from 1 to 5.', 400);
		}
		const titleCheck = validateReviewTitle(body.title ?? null);
		if (!titleCheck.ok) return errorJson(titleCheck.errors[0], 400);
		const bodyCheck = validateReviewBody(body.body);
		if (!bodyCheck.ok) return errorJson(bodyCheck.errors[0], 400);

		const existing = await query<{ user_id: string | null; status: string }>(
			'SELECT user_id, status FROM reviews WHERE id = $1',
			[reviewId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const row = existing.rows[0];
		if (row.user_id !== user.id) {
			logWarn(
				'review.update_forbidden',
				apiLogFields('PUT /api/reviews/[id]', requestId, {
					status: 403,
					reviewId,
					userId: user.id,
					ipHash,
				}),
			);
			return errorJson('You can only edit your own reviews.', 403);
		}
		if (row.status === 'hidden') {
			return errorJson('This review was deleted and cannot be edited.', 409);
		}

		// Owner-only in the same query (defence in depth) + back to
		// pending for re-moderation.
		const updated = await query<{ id: number }>(
			`UPDATE reviews
			 SET rating = $2, title = $3, body = $4, status = 'pending', updated_at = now()
			 WHERE id = $1 AND user_id = $5
			 RETURNING id`,
			[
				reviewId,
				rating,
				typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null,
				String(body.body).trim(),
				user.id,
			],
		);
		if (updated.rows.length === 0) {
			return errorJson('You can only edit your own reviews.', 403);
		}
		await safeAudit({
			actorUserId: user.id,
			action: 'review.updated',
			entityType: 'review',
			entityId: String(reviewId),
			details: { rating },
			ipHash,
		});
		logInfo(
			'review.updated',
			apiLogFields('PUT /api/reviews/[id]', requestId, {
				status: 200,
				reviewId,
				rating,
				userId: user.id,
				ipHash,
			}),
		);
		return json({
			ok: true,
			review: { id: reviewId, status: 'pending' },
			message: 'Review updated — it will appear after moderation.',
		});
	} catch (err) {
		return handleApiError(err, 'PUT /api/reviews/[id]', requestId);
	}
};

export const DELETE: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:review-del:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		const reviewId = parseId(params.id);
		if (reviewId === null) return errorJson('Invalid review id.', 400);

		const existing = await query<{ user_id: string | null }>(
			'SELECT user_id FROM reviews WHERE id = $1',
			[reviewId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const isOwner = existing.rows[0].user_id === user.id;
		const isModerator =
			user.role === 'moderator' || user.role === 'admin';
		if (!isOwner && !isModerator) {
			logWarn(
				'review.delete_forbidden',
				apiLogFields('DELETE /api/reviews/[id]', requestId, {
					status: 403,
					reviewId,
					userId: user.id,
					ipHash,
				}),
			);
			return errorJson('You can only delete your own reviews.', 403);
		}

		// Soft-delete only — the row stays for audit/moderation.
		await query(`UPDATE reviews SET status = 'hidden', updated_at = now() WHERE id = $1`, [
			reviewId,
		]);
		await safeAudit({
			actorUserId: user.id,
			action: 'review.deleted',
			entityType: 'review',
			entityId: String(reviewId),
			details: { by: isOwner ? 'owner' : user.role },
			ipHash,
		});
		logInfo(
			'review.deleted',
			apiLogFields('DELETE /api/reviews/[id]', requestId, {
				status: 200,
				reviewId,
				by: isOwner ? 'owner' : user.role,
				userId: user.id,
				ipHash,
			}),
		);
		return json({ ok: true, message: 'Review deleted.' });
	} catch (err) {
		return handleApiError(err, 'DELETE /api/reviews/[id]', requestId);
	}
};
