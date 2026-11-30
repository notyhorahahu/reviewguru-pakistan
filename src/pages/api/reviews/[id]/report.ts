// POST /api/reviews/[id]/report — report a review (logged-in only).
// Body { reason, details? }. Reason must be one of the allowlisted
// values. Creates a review_reports row (status='open') and bumps
// reviews.report_count. 409 when the user already has an open report
// on this review. Reports are the moderation queue's input (Phase 6).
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

const REASONS = ['spam', 'fake', 'offensive', 'wrong-business', 'other'] as const;

export const POST: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:report:${ipHash ?? 'unknown'}`);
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
		const reason = String(body.reason ?? '').trim();
		if (!(REASONS as readonly string[]).includes(reason)) {
			return errorJson(
				'Reason must be one of: spam, fake, offensive, wrong-business, other.',
				400,
			);
		}
		const details =
			typeof body.details === 'string' ? body.details.trim().slice(0, 1000) : null;

		const existing = await query<{ id: number }>(
			'SELECT id FROM reviews WHERE id = $1',
			[reviewId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const open = await query<{ id: string }>(
			`SELECT id FROM review_reports
			 WHERE review_id = $1 AND reporter_user_id = $2 AND status = 'open'`,
			[reviewId, user.id],
		);
		if (open.rows.length > 0) {
			return errorJson('You have already reported this review. A moderator will review it.', 409);
		}

		const inserted = await query<{ id: string }>(
			`INSERT INTO review_reports (review_id, reporter_user_id, reason, details)
			 VALUES ($1, $2, $3, $4)
			 RETURNING id`,
			[reviewId, user.id, reason, details],
		);
		await query(
			'UPDATE reviews SET report_count = report_count + 1 WHERE id = $1',
			[reviewId],
		);
		await safeAudit({
			actorUserId: user.id,
			action: 'review.reported',
			entityType: 'review',
			entityId: String(reviewId),
			details: { reason, reportId: inserted.rows[0].id },
			ipHash,
		});
		logInfo(
			'review.reported',
			apiLogFields('POST /api/reviews/[id]/report', requestId, {
				status: 201,
				reviewId,
				reason,
				reportId: inserted.rows[0].id,
				userId: user.id,
				ipHash,
			}),
		);
		return json(
			{
				ok: true,
				report: { id: inserted.rows[0].id, status: 'open' },
				message: 'Thanks — a moderator will review this report.',
			},
			201,
		);
	} catch (err) {
		return handleApiError(err, 'POST /api/reviews/[id]/report', requestId);
	}
};
