// GET /api/admin/stats — moderator+ only. Dashboard counts as JSON
// (same numbers as /admin). No auth -> 401; non-moderator -> 403;
// tables missing -> 503 "admin is being set up".
export const prerender = false;

import type { APIRoute } from 'astro';
import { handleApiError, json } from  '../../../lib/api-helpers';
import { getAdminStats } from  '../../../lib/moderation';
import { adminApiGuard } from  '../../../lib/admin-guard';

export const GET: APIRoute = async ({ request, cookies }) => {
	try {
		const guard = await adminApiGuard(request, cookies);
		if (guard instanceof Response) return guard;
		const stats = await getAdminStats();
		return json({ ok: true, stats });
	} catch (err) {
		return handleApiError(err);
	}
};
