// /api/reviews — POST create a review, GET public approved reviews.
// POST: Google sign-in at post time ONLY (the original ReviewGuru.lk
// pattern — no account, no /login page). The visitor writes the
// review, signs in with Google, and the signed `rgp_reviewer` cookie
// proves who they are. Body { businessSlug, rating 1-5, title?,
// body 40-5000 chars }. New reviews start status='pending' and are
// NOT shown publicly until approved. One review per Google identity
// per business (409 — migration 007's reviewer_key; before 007 is
// applied the check falls back to reviewer name).
// GET: public read of APPROVED reviews only (?businessSlug=...&status=approved).
export const prerender = false;

import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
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
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import {
	REVIEWER_COOKIE_NAME,
	verifyReviewerIdentity,
} from '../../../lib/oauth-google';
import {
	validateReviewBody,
	validateReviewTitle,
	validateSlug,
} from '../../../lib/validation';

/** SHA-256 of the Google sub — stored, never the raw sub or email. */
function reviewerKey(sub: string): string {
	return createHash('sha256').update(sub, 'utf8').digest('hex');
}

function isMissingColumn(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		(err as { code?: unknown }).code === '42703'
	);
}

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:reviews:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		// Google sign-in at post time: no reviewer cookie, no review.
		const reviewer = verifyReviewerIdentity(cookies.get(REVIEWER_COOKIE_NAME)?.value);
		if (!reviewer) {
			return errorJson('Sign in with Google to post your review.', 401);
		}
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

		const key = reviewerKey(reviewer.sub);
		// One review per Google identity per business. Migration 007
		// adds reviewer_key; before it is applied, fall back to a
		// reviewer-name check (weaker, but the insert still works).
		let duplicate = false;
		try {
			const existing = await query<{ id: number }>(
				`SELECT id FROM reviews
				 WHERE business_slug = $1 AND reviewer_key = $2 AND status <> 'hidden'`,
				[businessSlug, key],
			);
			duplicate = existing.rows.length > 0;
		} catch (err) {
			if (!isMissingColumn(err)) throw err;
			const existing = await query<{ id: number }>(
				`SELECT id FROM reviews
				 WHERE business_slug = $1 AND reviewer_name = $2 AND status <> 'hidden'`,
				[businessSlug, reviewer.name],
			);
			duplicate = existing.rows.length > 0;
		}
		if (duplicate) {
			logWarn(
				'review.create_duplicate',
				apiLogFields('POST /api/reviews', requestId, {
					status: 409,
					businessSlug,
					ipHash,
				}),
			);
			return errorJson(
				'You have already reviewed this business.',
				409,
			);
		}

		const title =
			typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
		const reviewBody = String(body.body).trim();
		let reviewId: number;
		try {
			const inserted = await query<{ id: number }>(
				`INSERT INTO reviews
				 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status, reviewer_key, reviewer_email_verified)
				 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, NULL, 'pending', $6, $7)
				 RETURNING id`,
				[businessSlug, reviewer.name, rating, title, reviewBody, key, reviewer.emailVerified],
			);
			reviewId = inserted.rows[0].id;
		} catch (err) {
			if (!isMissingColumn(err)) throw err;
			// Migration 007 not applied yet: same insert, no new columns.
			// A race with the fallback duplicate check surfaces as 23505
			// only when 007 IS applied, so no special-casing here.
			const inserted = await query<{ id: number }>(
				`INSERT INTO reviews
				 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status)
				 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, NULL, 'pending')
				 RETURNING id`,
				[businessSlug, reviewer.name, rating, title, reviewBody],
			);
			reviewId = inserted.rows[0].id;
		}
		logInfo(
			'review.created',
			apiLogFields('POST /api/reviews', requestId, {
				status: 201,
				reviewId,
				businessSlug,
				rating,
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
		const baseSelect = (verifiedExpr: string) => `
			SELECT r.id, r.reviewer_name, r.rating, r.title, r.body, r.created_at,
			        r.helpful_count, ${verifiedExpr} AS email_verified
			 FROM reviews r
			 LEFT JOIN users u ON u.id = r.user_id
			 WHERE r.business_slug = $1 AND r.status = 'approved'
			 ORDER BY r.created_at DESC
			 LIMIT $2 OFFSET $3`;
		let res;
		try {
			// Migration 007: Google-posted reviews carry their own
			// verified flag, no users row needed.
			res = await query<{
				id: number;
				reviewer_name: string;
				rating: number;
				title: string | null;
				body: string;
				created_at: string | Date;
				helpful_count: number;
				email_verified: boolean | null;
			}>(baseSelect(`(u.email_verified_at IS NOT NULL OR r.reviewer_email_verified)`), [
				businessSlug,
				pageSize,
				(page - 1) * pageSize,
			]);
		} catch (err) {
			if (!isMissingColumn(err)) throw err;
			res = await query<{
				id: number;
				reviewer_name: string;
				rating: number;
				title: string | null;
				body: string;
				created_at: string | Date;
				helpful_count: number;
				email_verified: boolean | null;
			}>(baseSelect(`(u.email_verified_at IS NOT NULL)`), [
				businessSlug,
				pageSize,
				(page - 1) * pageSize,
			]);
		}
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
				verified: row.email_verified === true,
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
