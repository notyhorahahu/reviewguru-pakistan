// POST /api/reviews/[id]/appeal — appeal a rejected/hidden review.
// Logged-in owner only: the review must belong to the caller and its
// status must be 'rejected' or 'hidden'. Body { reason } (10–2000
// chars). One open appeal per review per user (409 otherwise; the
// UNIQUE (review_id, appellant_user_id) index is the backstop).
// A moderator decides it on /admin/appeals.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getCurrentUser, requireAuth } from '../../../../lib/auth';
import { query } from '../../../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../../../lib/api-helpers';
import { apiLimiter } from '../../../../lib/rate-limit';

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:appeal:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		const reviewId = Number(params.id);
		if (!Number.isInteger(reviewId) || reviewId <= 0) {
			return errorJson('Invalid review id.', 400);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
		if (reason.length < 10) {
			return errorJson('Please explain why the decision was wrong (at least 10 characters).', 400);
		}
		if (reason.length > 2000) {
			return errorJson('Appeal reason must be at most 2000 characters.', 400);
		}

		const existing = await query<{
			id: number;
			user_id: string | null;
			status: string;
			business_slug: string;
		}>(
			'SELECT id, user_id, status, business_slug FROM reviews WHERE id = $1',
			[reviewId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const review = existing.rows[0];
		if (review.user_id !== user.id) {
			return errorJson('You can only appeal your own reviews.', 403);
		}
		if (review.status !== 'rejected' && review.status !== 'hidden') {
			return errorJson(
				'Only a rejected or hidden review can be appealed. This review is ' + review.status + '.',
				409,
			);
		}
		const open = await query<{ id: string }>(
			"SELECT id FROM review_appeals WHERE review_id = $1 AND appellant_user_id = $2 AND status = 'open'",
			[reviewId, user.id],
		);
		if (open.rows.length > 0) {
			return errorJson('You already have an open appeal for this review.', 409);
		}

		try {
			const inserted = await query<{ id: string }>(
				'INSERT INTO review_appeals (review_id, appellant_user_id, reason) VALUES ($1, $2, $3) RETURNING id',
				[reviewId, user.id, reason],
			);
			await safeAudit({
				actorUserId: user.id,
				action: 'review.appeal_created',
				entityType: 'review_appeal',
				entityId: inserted.rows[0].id,
				details: { reviewId, businessSlug: review.business_slug },
				ipHash,
			});
			return json(
				{
					ok: true,
					appeal: { id: inserted.rows[0].id, status: 'open' },
					message: 'Appeal submitted — a moderator will review it.',
				},
				201,
			);
		} catch (err) {
			if (
				typeof err === 'object' &&
				err !== null &&
				'code' in err &&
				(err as { code: unknown }).code === '23505'
			) {
				return errorJson('You already have an appeal for this review.', 409);
			}
			throw err;
		}
	} catch (err) {
		return handleApiError(err);
	}
};
