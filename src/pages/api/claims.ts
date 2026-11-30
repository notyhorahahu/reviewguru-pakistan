// POST /api/claims — claim a business (logged-in only).
// Body { businessSlug, verificationNote }. One PENDING claim per user
// per business (409 otherwise; a rejected claim may be re-filed).
// Creates a business_claims row (status='pending') for a moderator to
// review in Phase 6. Only an APPROVED claim ever shows a
// "Verified owner" badge — nothing here marks anything verified.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getCurrentUser, requireAuth } from '../../lib/auth';
import { query } from '../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../lib/api-helpers';
import { logInfo, logWarn } from '../../lib/logger';
import { apiLimiter } from '../../lib/rate-limit';
import { validateSlug } from '../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:claims:${ipHash ?? 'unknown'}`);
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
		const note =
			typeof body.verificationNote === 'string' ? body.verificationNote.trim() : '';
		if (note.length < 10) {
			return errorJson(
				'Please explain how you will prove you own this business (at least 10 characters).',
				400,
			);
		}
		if (note.length > 2000) {
			return errorJson('Verification note must be at most 2000 characters.', 400);
		}

		const businessSlug = String(body.businessSlug);
		const business = await query<{ slug: string }>(
			'SELECT slug FROM businesses WHERE slug = $1',
			[businessSlug],
		);
		if (business.rows.length === 0) {
			return errorJson('This business does not exist.', 404);
		}

		const pending = await query<{ id: string }>(
			`SELECT id FROM business_claims
			 WHERE business_slug = $1 AND user_id = $2 AND status = 'pending'`,
			[businessSlug, user.id],
		);
		if (pending.rows.length > 0) {
			return errorJson(
				'You already have a claim pending for this business. A moderator will review it.',
				409,
			);
		}

		try {
			const inserted = await query<{ id: string }>(
				`INSERT INTO business_claims (business_slug, user_id, verification_note)
				 VALUES ($1, $2, $3)
				 RETURNING id`,
				[businessSlug, user.id, note],
			);
			await safeAudit({
				actorUserId: user.id,
				action: 'claim.created',
				entityType: 'business_claim',
				entityId: inserted.rows[0].id,
				details: { businessSlug },
				ipHash,
			});
			logInfo(
				'claim.created',
				apiLogFields('POST /api/claims', requestId, {
					status: 201,
					claimId: inserted.rows[0].id,
					businessSlug,
					userId: user.id,
					ipHash,
				}),
			);
			return json(
				{
					ok: true,
					claim: { id: inserted.rows[0].id, status: 'pending' },
					message:
						'Claim submitted — a moderator will review your proof of ownership.',
				},
				201,
			);
		} catch (err) {
			// Race with the partial unique index: same 409 as above.
			if (
				typeof err === 'object' &&
				err !== null &&
				'code' in err &&
				(err as { code: unknown }).code === '23505'
			) {
				return errorJson(
					'You already have a claim pending for this business. A moderator will review it.',
					409,
				);
			}
			throw err;
		}
	} catch (err) {
		return handleApiError(err, 'POST /api/claims', requestId);
	}
};
