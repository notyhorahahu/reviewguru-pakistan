// POST /api/admin/appeals/[id]/decide — moderator+ only.
// Body { decision: 'uphold'|'overturn', reason?, confirm: true }.
// Uphold: the appeal closes as 'upheld' and the review stays
// rejected/hidden. Overturn: the appeal closes as 'overturned' and
// the review goes back to 'approved' (public again). Both are
// audit-logged with the actor and the reason.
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

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const appealId = String(params.id ?? '').trim();
		if (!appealId) return errorJson('Invalid appeal id.', 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		const decision = String(body.decision ?? '').trim();
		if (decision !== 'uphold' && decision !== 'overturn') {
			return errorJson("Decision must be 'uphold' or 'overturn'.", 400);
		}
		const reason = optionalReason(body);

		const existing = await query<{
			id: string;
			status: string;
			review_id: number;
			appellant_user_id: string;
		}>(
			'SELECT id, status, review_id, appellant_user_id FROM review_appeals WHERE id = $1',
			[appealId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This appeal does not exist.', 404);
		}
		if (existing.rows[0].status !== 'open') {
			return errorJson('This appeal has already been decided.', 409);
		}
		const appeal = existing.rows[0];
		const newStatus = decision === 'uphold' ? 'upheld' : 'overturned';
		await query(
			'UPDATE review_appeals SET status = $1, decided_at = now(), decided_by = $2 WHERE id = $3',
			[newStatus, user.id, appealId],
		);
		if (decision === 'overturn') {
			await query(
				"UPDATE reviews SET status = 'approved' WHERE id = $1",
				[appeal.review_id],
			);
		}
		await safeAudit({
			actorUserId: user.id,
			action: 'moderation.appeal_' + newStatus,
			entityType: 'review_appeal',
			entityId: appealId,
			details: {
				reviewId: appeal.review_id,
				appellantUserId: appeal.appellant_user_id,
				decision,
				reason,
			},
			ipHash,
		});
		return json({ ok: true, appeal: { id: appealId, status: newStatus } });
	} catch (err) {
		return handleApiError(err);
	}
};
