// POST /api/admin/claims/[id]/decide — ADMIN ONLY (not moderators).
// Body { decision: 'approve'|'reject', reason?, confirm: true }.
// Approve: claim -> approved (decided_at/decided_by recorded) and the
// claimant is granted the business_owner role when they are still a
// customer (moderators/admins keep their role — never demoted by a
// claim). The Verified owner badge is derived from the approved claim,
// so there is no separate flag to set. Reject requires a reason; the
// claimant may file a new claim afterwards.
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
		const guard = await adminApiGuard(request, cookies, ['admin']);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const claimId = String(params.id ?? '').trim();
		if (!claimId) return errorJson('Invalid claim id.', 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		const decision = String(body.decision ?? '').trim();
		if (decision !== 'approve' && decision !== 'reject') {
			return errorJson("Decision must be 'approve' or 'reject'.", 400);
		}
		const reason = optionalReason(body);
		if (decision === 'reject' && !reason) {
			return errorJson('A reason is required to reject a claim.', 400);
		}

		const existing = await query<{
			id: string;
			status: string;
			user_id: string;
			business_slug: string;
		}>(
			'SELECT id, status, user_id, business_slug FROM business_claims WHERE id = $1',
			[claimId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This claim does not exist.', 404);
		}
		if (existing.rows[0].status !== 'pending') {
			return errorJson('This claim has already been decided.', 409);
		}
		const claim = existing.rows[0];
		const newStatus = decision === 'approve' ? 'approved' : 'rejected';
		await query(
			'UPDATE business_claims SET status = $1, decided_at = now(), decided_by = $2 WHERE id = $3',
			[newStatus, user.id, claimId],
		);
		let roleGranted = false;
		if (decision === 'approve') {
			const updated = await query<{ role: string }>(
				"UPDATE users SET role = 'business_owner' WHERE id = $1 AND role = 'customer' RETURNING role",
				[claim.user_id],
			);
			roleGranted = updated.rows.length > 0;
		}
		await safeAudit({
			actorUserId: user.id,
			action: 'moderation.claim_' + newStatus,
			entityType: 'business_claim',
			entityId: claimId,
			details: {
				businessSlug: claim.business_slug,
				claimantUserId: claim.user_id,
				roleGranted,
				reason,
			},
			ipHash,
		});
		return json({
			ok: true,
			claim: { id: claimId, status: newStatus },
			roleGranted,
		});
	} catch (err) {
		return handleApiError(err);
	}
};
