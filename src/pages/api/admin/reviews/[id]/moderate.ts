// POST /api/admin/reviews/[id]/moderate — moderator+ only.
// Body { action: 'approve'|'reject'|'hide', reason?, confirm: true }.
// Reject requires a reason; hide records one when given. The reason
// lives in the audit log (details.reason) so the appeals page can show
// the author why. Approved-only aggregates mean approving here is what
// makes a review public (and rejecting/hiding removes it from the
// biz page immediately).
export const prerender = false;

import type { APIRoute } from 'astro';
import { query } from '../../../../../lib/db';
import {
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../../../../lib/api-helpers';
import { adminApiGuard, optionalReason, requireConfirm } from '../../../../../lib/admin-guard';

const ACTIONS = ['approve', 'reject', 'hide'] as const;
const STATUS_FOR_ACTION: Record<string, string> = {
	approve: 'approved',
	reject: 'rejected',
	hide: 'hidden',
};

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const reviewId = Number(params.id);
		if (!Number.isInteger(reviewId) || reviewId <= 0) {
			return errorJson('Invalid review id.', 400);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		const action = String(body.action ?? '').trim();
		if (!(ACTIONS as readonly string[]).includes(action)) {
			return errorJson('Action must be one of: approve, reject, hide.', 400);
		}
		const reason = optionalReason(body);
		if (action === 'reject' && !reason) {
			return errorJson('A reason is required to reject a review.', 400);
		}

		const existing = await query<{ id: number; status: string }>(
			'SELECT id, status FROM reviews WHERE id = $1',
			[reviewId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const status = STATUS_FOR_ACTION[action];
		await query('UPDATE reviews SET status = $1 WHERE id = $2', [status, reviewId]);
		await safeAudit({
			actorUserId: user.id,
			action: 'moderation.review_' + status,
			entityType: 'review',
			entityId: String(reviewId),
			details: { fromStatus: existing.rows[0].status, toStatus: status, reason },
			ipHash,
		});
		return json({ ok: true, review: { id: reviewId, status } });
	} catch (err) {
		return handleApiError(err);
	}
};
