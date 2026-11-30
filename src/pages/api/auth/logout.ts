// POST /api/auth/logout — destroy this session, clear the cookie.
// CSRF-checked; works even when the session is already gone.
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	SESSION_COOKIE_NAME,
	destroySessionByToken,
	getCurrentUser,
} from '../../../lib/auth';
import {
	checkCsrf,
	clientIpHash,
	clearSessionCookie,
	csrfError,
	handleApiError,
	json,
	safeAudit,
} from '../../../lib/api-helpers';

export const POST: APIRoute = async ({ request, cookies }) => {
	try {
		if (!checkCsrf(request, cookies)) return csrfError();
		const rawToken = cookies.get(SESSION_COOKIE_NAME)?.value;
		let userId: string | null = null;
		try {
			const user = await getCurrentUser(cookies);
			userId = user?.id ?? null;
		} catch {
			// DB not ready — still clear the cookie below.
		}
		if (rawToken) {
			try {
				await destroySessionByToken(rawToken);
			} catch {
				// Session already gone / DB down — logout still succeeds.
			}
		}
		clearSessionCookie(cookies);
		await safeAudit({
			actorUserId: userId,
			action: 'auth.logout',
			ipHash: clientIpHash(request),
		});
		return json({ ok: true });
	} catch (err) {
		return handleApiError(err);
	}
};
