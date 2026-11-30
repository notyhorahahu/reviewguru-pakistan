// POST /api/admin/reports/[id]/resolve — moderator+ only.
// Body { status: 'reviewed'|'actioned'|'dismissed', note?, confirm: true }.
// 'actioned' requires a note saying what was done to the review.
// Resolving a report never edits the review itself — use the review
// moderation route for that. Only open reports can be resolved.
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

const STATUSES = ['reviewed', 'actioned', 'dismissed'] as const;

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const reportId = String(params.id ?? '').trim();
		if (!reportId) return errorJson('Invalid report id.', 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		const status = String(body.status ?? '').trim();
		if (!(STATUSES as readonly string[]).includes(status)) {
			return errorJson('Status must be one of: reviewed, actioned, dismissed.', 400);
		}
		const note = optionalReason(body);
		if (status === 'actioned' && !note) {
			return errorJson('A note is required when a report is marked actioned — say what was done to the review.', 400);
		}

		const existing = await query<{ id: string; status: string; review_id: number }>(
			'SELECT id, status, review_id FROM review_reports WHERE id = $1',
			[reportId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This report does not exist.', 404);
		}
		if (existing.rows[0].status !== 'open') {
			return errorJson('This report has already been resolved.', 409);
		}
		await query(
			'UPDATE review_reports SET status = $1, resolved_at = now(), resolved_by = $2 WHERE id = $3',
			[status, user.id, reportId],
		);
		await safeAudit({
			actorUserId: user.id,
			action: 'moderation.report_resolved',
			entityType: 'review_report',
			entityId: reportId,
			details: { reviewId: existing.rows[0].review_id, status, note },
			ipHash,
		});
		return json({ ok: true, report: { id: reportId, status } });
	} catch (err) {
		return handleApiError(err);
	}
};
