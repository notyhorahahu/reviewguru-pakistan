// /api/reviews — POST create a review, GET public approved reviews.
// POST: signed-in only. Body { businessSlug, rating 1-5, title?,
// body 40-5000 chars }. New reviews start status='pending' (moderation
// queue) and are NOT shown publicly until approved. One review per
// user per business (409 — edit the existing one instead).
// GET: public read of APPROVED reviews only (?businessSlug=...&status=approved).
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
	isDbNotReadyError,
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
	validateSlug,
} from '../../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:reviews:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const currentUser = await getCurrentUser(cookies);
		const user = requireAuth(currentUser);
		if (!checkCsrf(request, cookies)) return csrfError();

		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);

		const slugCheck = validateSlug(body.businessSlug);
		if (!slugCheck.ok) return errorJson(slugCheck.errors[0], 400);
		const rating = Number(body.rating);
		if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
			return errorJson('Rating must be a whole number from 1 to 5.', 400);
		}
		const titleCheck = validateReviewTitle(body.title ?? null);
		if (!titleCheck.ok) return errorJson(titleCheck.errors[0], 400);
		const bodyCheck = validateReviewBody(body.body);
		if (!bodyCheck.ok) return errorJson(bodyCheck.errors[0], 400);

		const businessSlug = String(body.businessSlug);
		const business = await query<{ slug: string }>(
			'SELECT slug FROM businesses WHERE slug = $1',
			[businessSlug],
		);
		if (business.rows.length === 0) {
			return errorJson('This business does not exist.', 404);
		}

		const existing = await query<{ id: number; status: string }>(
			`SELECT id, status FROM reviews
			 WHERE business_slug = $1 AND user_id = $2 AND status <> 'hidden'`,
			[businessSlug, user.id],
		);
		if (existing.rows.length > 0) {
			logWarn(
				'review.create_duplicate',
				apiLogFields('POST /api/reviews', requestId, {
					status: 409,
					businessSlug,
					userId: user.id,
				}),
			);
			return errorJson(
				'You have already reviewed this business. Edit your existing review instead.',
				409,
			);
		}

		const inserted = await query<{ id: number }>(
			`INSERT INTO reviews
			 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status)
			 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, $6, 'pending')
			 RETURNING id`,
			[
				businessSlug,
				user.displayName,
				rating,
				typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null,
				String(body.body).trim(),
				user.id,
			],
		);
		const reviewId = inserted.rows[0].id;
		await safeAudit({
			actorUserId: user.id,
			action: 'review.created',
			entityType: 'review',
			entityId: String(reviewId),
			details: { businessSlug, rating },
			ipHash,
		});
		logInfo(
			'review.created',
			apiLogFields('POST /api/reviews', requestId, {
				status: 201,
				reviewId,
				businessSlug,
				rating,
				userId: user.id,
				ipHash,
			}),
		);
		return json(
			{
				ok: true,
				review: { id: reviewId, status: 'pending' },
				message: 'Review submitted — it will appear after moderation.',
			},
			201,
		);
	} catch (err) {
		return handleApiError(err, 'POST /api/reviews', requestId);
	}
};

export const GET: APIRoute = async ({ request, url, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const businessSlug = url.searchParams.get('businessSlug') ?? '';
		const status = url.searchParams.get('status') ?? 'approved';
		const slugCheck = validateSlug(businessSlug);
		if (!slugCheck.ok) return errorJson(slugCheck.errors[0], 400);
		if (status !== 'approved') {
			return errorJson('Only approved reviews are publicly readable.', 400);
		}
		const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
		const pageSize = Math.min(
			50,
			Math.max(1, Number(url.searchParams.get('pageSize') ?? '20') || 20),
		);
		const res = await query<{
			id: number;
			reviewer_name: string;
			rating: number;
			title: string | null;
			body: string;
			created_at: string | Date;
			helpful_count: number;
			email_verified_at: Date | null;
		}>(
			`SELECT r.id, r.reviewer_name, r.rating, r.title, r.body, r.created_at,
			        r.helpful_count, u.email_verified_at
			 FROM reviews r
			 LEFT JOIN users u ON u.id = r.user_id
			 WHERE r.business_slug = $1 AND r.status = 'approved'
			 ORDER BY r.created_at DESC
			 LIMIT $2 OFFSET $3`,
			[businessSlug, pageSize, (page - 1) * pageSize],
		);
		return json({
			ok: true,
			reviews: res.rows.map((row) => ({
				id: row.id,
				reviewerName: row.reviewer_name,
				rating: row.rating,
				title: row.title,
				body: row.body,
				createdAt:
					row.created_at instanceof Date
						? row.created_at.toISOString().slice(0, 10)
						: String(row.created_at).slice(0, 10),
				helpfulCount: row.helpful_count,
				// Verified only when the author email is verified AND approved.
				verified: row.email_verified_at !== null,
			})),
			page,
			pageSize,
		});
	} catch (err) {
		// Public read degrades to an empty list when the DB/tables are
		// not ready — the biz page renders from the seed fallback anyway.
		if (isDbNotReadyError(err)) {
			return json({ ok: true, reviews: [], page: 1, pageSize: 20 });
		}
		logWarn(
			'api_error',
			apiLogFields('GET /api/reviews', requestId, { status: 500 }),
			err,
		);
		return errorJson('Could not load reviews. Please try again.', 500);
	}
};
