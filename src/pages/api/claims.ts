// POST /api/claims — claim a business (simple form, no account).
// The original has claim-listing as a form for the business, not a
// login account. Body { businessSlug, claimantName, claimantEmail,
// claimantPhone?, verificationNote }. One PENDING claim per email per
// business (409 otherwise; a rejected claim may be re-filed).
// Creates a business_claims row (status='pending'). Only an APPROVED
// claim ever shows a "Verified owner" badge — nothing here marks
// anything verified. Needs migration 007 (claimant_* columns +
// nullable user_id); until 007 is applied the route answers an
// honest 503 instead of pretending the claim was stored.
export const prerender = false;

import type { APIRoute } from 'astro';
import { query } from '../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	isDbNotReadyError,
	json,
	readJsonBody,
} from '../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../lib/api-helpers';
import { logInfo } from '../../lib/logger';
import { apiLimiter } from '../../lib/rate-limit';
import { validateSlug } from '../../lib/validation';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:claims:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		if (!checkCsrf(request, cookies)) return csrfError();

		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const slugCheck = validateSlug(body.businessSlug);
		if (!slugCheck.ok) return errorJson(slugCheck.errors[0], 400);
		const name = typeof body.claimantName === 'string' ? body.claimantName.trim() : '';
		if (name.length < 2) {
			return errorJson('Please enter your name.', 400);
		}
		if (name.length > 120) {
			return errorJson('Name must be at most 120 characters.', 400);
		}
		const email =
			typeof body.claimantEmail === 'string' ? body.claimantEmail.trim().toLowerCase() : '';
		if (!EMAIL_RE.test(email)) {
			return errorJson('Please enter a valid business email address.', 400);
		}
		const phone =
			typeof body.claimantPhone === 'string' ? body.claimantPhone.trim().slice(0, 40) : '';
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

		try {
			const pending = await query<{ id: string }>(
				`SELECT id FROM business_claims
				 WHERE business_slug = $1 AND claimant_email = $2 AND status = 'pending'`,
				[businessSlug, email],
			);
			if (pending.rows.length > 0) {
				return errorJson(
					'A claim for this business from this email is already pending.',
					409,
				);
			}
		} catch (err) {
			if (isDbNotReadyError(err)) {
				// Migration 007 not applied yet — the claim cannot be
				// stored. Honest 503, never a fake success.
				return errorJson(
					'Claiming is being set up — please try again shortly.',
					503,
				);
			}
			throw err;
		}

		try {
			const inserted = await query<{ id: string }>(
				`INSERT INTO business_claims
				 (business_slug, user_id, claimant_name, claimant_email, claimant_phone, verification_note)
				 VALUES ($1, NULL, $2, $3, $4, $5)
				 RETURNING id`,
				[businessSlug, name, email, phone || null, note],
			);
			logInfo(
				'claim.created',
				apiLogFields('POST /api/claims', requestId, {
					status: 201,
					claimId: inserted.rows[0].id,
					businessSlug,
					ipHash,
				}),
			);
			return json(
				{
					ok: true,
					claim: { id: inserted.rows[0].id, status: 'pending' },
					message:
						'Claim submitted — we will contact you about proving ownership.',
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
					'A claim for this business from this email is already pending.',
					409,
				);
			}
			if (isDbNotReadyError(err)) {
				return errorJson(
					'Claiming is being set up — please try again shortly.',
					503,
				);
			}
			throw err;
		}
	} catch (err) {
		return handleApiError(err, 'POST /api/claims', requestId);
	}
};
