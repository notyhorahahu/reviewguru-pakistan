// POST /api/admin/users/[id]/active — moderator+ only.
// Body { active: boolean, confirm: true }.
// Deactivating signs the user out everywhere (all sessions destroyed)
// and blocks sign-in; reactivating restores it. Rules:
//   * Nobody can deactivate themselves.
//   * A moderator can only deactivate/reactivate customers and
//     business owners — touching a moderator or admin account needs
//     an admin.
export const prerender = false;

import type { APIRoute } from 'astro';
import { destroyAllSessionsForUser, hashToken } from '../../../../../lib/auth';
import { query } from '../../../../../lib/db';
import {
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../../../../lib/api-helpers';
import { adminApiGuard, requireConfirm } from '../../../../../lib/admin-guard';

export const POST: APIRoute = async ({ request, cookies, params }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const { user, ipHash } = guard;

		const targetId = String(params.id ?? '').trim();
		if (!targetId) return errorJson('Invalid user id.', 400);
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const confirm = requireConfirm(body);
		if (confirm) return confirm;
		if (typeof body.active !== 'boolean') {
			return errorJson('active must be true or false.', 400);
		}
		const active = body.active;
		if (targetId === user.id) {
			return errorJson('You cannot deactivate your own account.', 403);
		}

		const existing = await query<{ id: string; role: string; email: string; is_active: boolean }>(
			'SELECT id, role, email, is_active FROM users WHERE id = $1',
			[targetId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This user does not exist.', 404);
		}
		const target = existing.rows[0];
		if (
			(target.role === 'moderator' || target.role === 'admin') &&
			user.role !== 'admin'
		) {
			return errorJson('Only an admin can change a moderator or admin account.', 403);
		}
		if (target.is_active === active) {
			return json({ ok: true, user: { id: targetId, isActive: active } });
		}
		await query('UPDATE users SET is_active = $1 WHERE id = $2', [active, targetId]);
		if (!active) {
			// Deactivated accounts cannot sign in; kill live sessions too.
			await destroyAllSessionsForUser(targetId);
		}
		await safeAudit({
			actorUserId: user.id,
			action: active ? 'admin.user_reactivated' : 'admin.user_deactivated',
			entityType: 'user',
			entityId: targetId,
			details: { emailHash: hashToken(target.email), role: target.role },
			ipHash,
		});
		return json({ ok: true, user: { id: targetId, isActive: active } });
	} catch (err) {
		return handleApiError(err);
	}
};
