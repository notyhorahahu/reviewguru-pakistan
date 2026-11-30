// POST /api/admin/businesses/[slug]/visibility — moderator+ only.
// Body { status: 'visible'|'hidden', reason?, confirm: true }.
// Hiding requires a reason. Writes a business_status row (upsert) —
// never a column on businesses, never a delete. A hidden business
// returns 404 on its public page and is filtered out of the public
// lists. Unhiding flips the same row back to 'visible' so the history
// survives.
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
import { validateSlug } from '../../../../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const slug = String(params.slug ?? '').trim();
		const slugCheck = validateSlug(slug);
		if (!slugCheck.ok) return errorJson(slugCheck.errors[0], 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		const status = String(body.status ?? '').trim();
		if (status !== 'visible' && status !== 'hidden') {
			return errorJson("Status must be 'visible' or 'hidden'.", 400);
		}
		const reason = optionalReason(body);
		if (status === 'hidden' && !reason) {
			return errorJson('A reason is required to hide a business.', 400);
		}

		const existing = await query<{ slug: string; name: string }>(
			'SELECT slug, name FROM businesses WHERE slug = $1',
			[slug],
		);
		if (existing.rows.length === 0) {
			return errorJson('This business does not exist.', 404);
		}
		await query(
			'INSERT INTO business_status (business_slug, status, reason, set_by) VALUES ($1, $2, $3, $4) ' +
				'ON CONFLICT (business_slug) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, set_at = now()',
			[slug, status, reason, user.id],
		);
		await safeAudit({
			actorUserId: user.id,
			action: 'moderation.business_' + status,
			entityType: 'business',
			entityId: slug,
			details: { name: existing.rows[0].name, reason },
			ipHash,
		});
		return json({ ok: true, business: { slug, status } });
	} catch (err) {
		return handleApiError(err);
	}
};
