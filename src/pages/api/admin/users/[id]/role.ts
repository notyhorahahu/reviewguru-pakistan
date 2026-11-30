// POST /api/admin/users/[id]/role — moderator+ only.
// Body { role, confirm: true }.
// Rules (all enforced here, not just in the UI):
//   * Nobody can change their own role (no self-escalation, no
//     self-lockout by demoting yourself out of admin).
//   * A moderator can never promote anyone to admin — only an admin can.
//   * An admin may not demote another admin to a lower role through
//     this route (use the database directly for that rare case, with
//     a second admin present); demoting the last admin would lock the
//     site out of admin, so it is refused here.
export const prerender = false;

import type { APIRoute } from 'astro';
import { hashToken, isValidRole } from '../../../../../lib/auth';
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
		const role = String(body.role ?? '').trim();
		if (!isValidRole(role)) {
			return errorJson('Role must be one of: customer, business_owner, moderator, admin.', 400);
		}
		if (targetId === user.id) {
			return errorJson('You cannot change your own role.', 403);
		}
		if (role === 'admin' && user.role !== 'admin') {
			return errorJson('Only an admin can grant the admin role.', 403);
		}

		const existing = await query<{ id: string; role: string; email: string }>(
			'SELECT id, role, email FROM users WHERE id = $1',
			[targetId],
		);
		if (existing.rows.length === 0) {
			return errorJson('This user does not exist.', 404);
		}
		const target = existing.rows[0];
		if (target.role === 'admin' && role !== 'admin') {
			return errorJson(
				'Another admin cannot be demoted through this page — an admin demotion needs a second admin and a direct database change.',
				403,
			);
		}
		if (target.role === role) {
			return json({ ok: true, user: { id: targetId, role } });
		}
		await query('UPDATE users SET role = $1 WHERE id = $2', [role, targetId]);
		await safeAudit({
			actorUserId: user.id,
			action: 'admin.user_role_changed',
			entityType: 'user',
			entityId: targetId,
			details: { emailHash: hashToken(target.email), fromRole: target.role, toRole: role },
			ipHash,
		});
		return json({ ok: true, user: { id: targetId, role } });
	} catch (err) {
		return handleApiError(err);
	}
};
