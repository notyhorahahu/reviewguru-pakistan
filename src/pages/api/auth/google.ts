// GET /api/auth/google — start Google sign-in at review-post time.
// This is the ONLY Google sign-in entry point on the site (the
// original ReviewGuru.lk pattern): a visitor writes a review, then
// signs in with Google to post it. There is no /login page and no
// account — `?next=` must be a /write-review/{slug} URL (validated
// by safeOAuthNext) and the callback sends the visitor straight back
// there. When Google OAuth is not configured (no OAuth client exists
// yet — see docs/google-oauth-setup.md) this redirects back to the
// write-review page with an honest error instead of sending the
// visitor to a dead Google flow.
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	generateOAuthState,
	getGoogleAuthUrl,
	isGoogleOAuthConfigured,
	safeOAuthNext,
} from '../../../lib/oauth-google';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';

export const GET: APIRoute = async ({ url, cookies, redirect, locals }) => {
	const requestId = getRequestId(locals);
	const next = safeOAuthNext(url.searchParams.get('next'));
	if (!isGoogleOAuthConfigured()) {
		logWarn(
			'auth.google_unavailable',
			apiLogFields('GET /api/auth/google', requestId, { status: 302 }),
		);
		return redirect(`${next}?error=google-unavailable`, 302);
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
	cookies.set('rgp_oauth_next', next, {
		path: '/',
		httpOnly: true,
		secure: import.meta.env.PROD,
		sameSite: 'lax',
		maxAge: 600,
	});
	return redirect(getGoogleAuthUrl(state), 302);
};
