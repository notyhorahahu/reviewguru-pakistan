// POST /api/reviews/[id]/helpful — helpful vote (logged-in only).
// Body { vote: 1 | -1 | 0 (remove my vote) }. One vote per user per
// review (UNIQUE + upsert). helpful_count is recomputed from
// review_votes on every vote (COUNT of +1 votes). You cannot vote on
// your own review, or on a review that is not public (pending/hidden).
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
import { apiLogFields, getRequestId } from '../../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../../lib/logger';
import { apiLimiter } from '../../../../lib/rate-limit';

export const POST: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:helpful:${ipHash ?? 'unknown'}`);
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
		const vote = Number(body.vote);
		if (vote !== 1 && vote !== -1 && vote !== 0) {
			return errorJson('Vote must be 1 (helpful), -1 (not helpful), or 0 (remove).', 400);
		}

		const existing = await query<{
			user_id: string | null;
			source: string;
			status: string;
		}>('SELECT user_id, source, status FROM reviews WHERE id = $1', [reviewId]);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const row = existing.rows[0];
		if (row.source === 'native' && row.status !== 'approved') {
			return errorJson('This review does not exist.', 404);
		}
		if (row.user_id === user.id) {
			logWarn(
				'review.vote_forbidden',
				apiLogFields('POST /api/reviews/[id]/helpful', requestId, {
					status: 403,
					reviewId,
					userId: user.id,
					reason: 'own_review',
				}),
			);
			return errorJson('You cannot vote on your own review.', 403);
		}

		if (vote === 0) {
			await query(
				'DELETE FROM review_votes WHERE review_id = $1 AND user_id = $2',
				[reviewId, user.id],
			);
		} else {
			await query(
				`INSERT INTO review_votes (review_id, user_id, vote)
				 VALUES ($1, $2, $3)
				 ON CONFLICT (review_id, user_id)
				 DO UPDATE SET vote = EXCLUDED.vote, updated_at = now()`,
				[reviewId, user.id, vote],
			);
		}

		const recomputed = await query<{ helpful_count: number }>(
			`UPDATE reviews
			 SET helpful_count = (
			   SELECT COUNT(*) FROM review_votes
			   WHERE review_id = $1 AND vote = 1
			 )
			 WHERE id = $1
			 RETURNING helpful_count`,
			[reviewId],
		);
		await safeAudit({
			actorUserId: user.id,
			action: 'review.voted',
			entityType: 'review',
			entityId: String(reviewId),
			details: { vote },
			ipHash,
		});
		logInfo(
			'review.voted',
			apiLogFields('POST /api/reviews/[id]/helpful', requestId, {
				status: 200,
				reviewId,
				vote,
				helpfulCount: recomputed.rows[0]?.helpful_count ?? 0,
				userId: user.id,
				ipHash,
			}),
		);
		return json({
			ok: true,
			helpfulCount: recomputed.rows[0]?.helpful_count ?? 0,
			vote,
		});
	} catch (err) {
		return handleApiError(err, 'POST /api/reviews/[id]/helpful', requestId);
	}
};
