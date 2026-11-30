// GET /api/auth/me — the current signed-in user, or 401.
// Never returns the password hash. Users table missing -> 503.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getCurrentUser } from '../../../lib/auth';
import { errorJson, handleApiError, json } from '../../../lib/api-helpers';

export const GET: APIRoute = async ({ cookies }) => {
	try {
		const user = await getCurrentUser(cookies);
		if (!user) return errorJson('Sign in required.', 401);
		return json({
			ok: true,
			user: {
				id: user.id,
				email: user.email,
				displayName: user.displayName,
				role: user.role,
				emailVerifiedAt: user.emailVerifiedAt,
			},
		});
	} catch (err) {
		return handleApiError(err);
	}
};
