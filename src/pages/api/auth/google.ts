// GET /api/auth/google — start Google sign-in.
// Redirects to accounts.google.com with a random `state` (stored in a
// short-lived httpOnly cookie, checked by the callback). When Google
// OAuth is not configured (no OAuth client exists yet — see
// docs/google-oauth-setup.md) this redirects to /login with an honest
// error instead of sending the user to a dead Google flow.
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	generateOAuthState,
	getGoogleAuthUrl,
	isGoogleOAuthConfigured,
} from '../../../lib/oauth-google';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';

export const GET: APIRoute = async ({ cookies, redirect, locals }) => {
	const requestId = getRequestId(locals);
	if (!isGoogleOAuthConfigured()) {
		logWarn(
			'auth.google_unavailable',
			apiLogFields('GET /api/auth/google', requestId, { status: 302 }),
		);
		return redirect('/login?error=google-unavailable', 302);
	}
	logInfo(
		'auth.google_started',
		apiLogFields('GET /api/auth/google', requestId, { status: 302 }),
	);
	const state = generateOAuthState();
	cookies.set('rgp_oauth_state', state, {
		path: '/',
		httpOnly: true,
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: 600, // 10 minutes — the redirect round-trip only
	});
	return redirect(getGoogleAuthUrl(state), 302);
};
