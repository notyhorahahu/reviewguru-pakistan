// POST /api/reviews/[id]/report — report a review, no account needed.
// Body { reason, details? }. Reason must be one of the allowlisted
// values. One open report per browser per review (409 otherwise —
// migration 007's reporter_key; before 007 is applied the report is
// still counted and logged, but the duplicate check cannot run).
// Creates a review_reports row (status='open') and bumps
// reviews.report_count. There is no admin panel on this site
// (same-to-same with ReviewGuru.lk), so reports are reviewed through
// the data pipeline / DB, not a web queue.
export const prerender = false;

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { query } from '../../../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
} from '../../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../../lib/logger';
import { apiLimiter } from '../../../../lib/rate-limit';
import { VOTER_COOKIE_NAME } from '../../../../lib/security';

const REASONS = ['spam', 'fake', 'offensive', 'wrong-business', 'other'] as const;

function isMissingColumn(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		(err as { code?: unknown }).code === '42703'
	);
}

export const POST: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:report:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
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

		// Per-browser reporter id (shared with helpful votes).
		let reporterKey = cookies.get(VOTER_COOKIE_NAME)?.value;
		if (!reporterKey) reporterKey = randomUUID();

		let reportId: string | null = null;
		try {
			const open = await query<{ id: string }>(
				`SELECT id FROM review_reports
				 WHERE review_id = $1 AND reporter_key = $2 AND status = 'open'`,
				[reviewId, reporterKey],
			);
			if (open.rows.length > 0) {
				return errorJson('You have already reported this review.', 409);
			}
			const inserted = await query<{ id: string }>(
				`INSERT INTO review_reports (review_id, reporter_user_id, reporter_key, reason, details)
				 VALUES ($1, NULL, $2, $3, $4)
				 RETURNING id`,
				[reviewId, reporterKey, reason, details],
			);
			reportId = inserted.rows[0].id;
		} catch (err) {
			if (!isMissingColumn(err)) throw err;
			// Migration 007 not applied yet: the report cannot be
			// stored as a row, so it is counted + logged instead —
			// never silently dropped, never a 500.
			logWarn(
				'review.report_unstored',
				apiLogFields('POST /api/reviews/[id]/report', requestId, {
					status: 201,
					reviewId,
					reason,
					ipHash,
				}),
			);
		}
		await query(
			'UPDATE reviews SET report_count = report_count + 1 WHERE id = $1',
			[reviewId],
		);
		logInfo(
			'review.reported',
			apiLogFields('POST /api/reviews/[id]/report', requestId, {
				status: 201,
				reviewId,
				reason,
				reportId,
				ipHash,
			}),
		);
		const res = json(
			{
				ok: true,
				report: reportId ? { id: reportId, status: 'open' } : { status: 'open' },
				message: 'Thanks — your report has been received.',
			},
			201,
		);
		res.headers.append(
			'set-cookie',
			`${VOTER_COOKIE_NAME}=${reporterKey}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax; HttpOnly${import.meta.env.PROD ? '; Secure' : ''}`,
		);
		return res;
	} catch (err) {
		return handleApiError(err, 'POST /api/reviews/[id]/report', requestId);
	}
};
