// GET /api/auth/google/callback — finish Google sign-in.
// Validates `state` against the cookie (CSRF on the OAuth round-trip),
// exchanges the code for tokens, loads the Google profile, finds or
// creates the user + oauth_identities row, creates a session and
// redirects to /account. Any failure redirects to /login with an
// honest error code the login page explains — never a stack trace.
export const prerender = false;

import type { APIRoute } from 'astro';
import { validateCsrfToken } from '../../../../lib/auth';
import { completeGoogleSignIn } from '../../../../lib/oauth-google';
import {
	clientIpHash,
	isDbNotReadyError,
	safeAudit,
	setSessionCookie,
} from '../../../../lib/api-helpers';

export const GET: APIRoute = async ({ url, cookies, request, redirect }) => {
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const storedState = cookies.get('rgp_oauth_state')?.value;
	cookies.delete('rgp_oauth_state', { path: '/' });

	if (url.searchParams.get('error')) {
		return redirect('/login?error=google-denied', 302);
	}
	if (!code || !state || !validateCsrfToken(state, storedState)) {
		return redirect('/login?error=google-state', 302);
	}

	try {
		const { user, sessionToken } = await completeGoogleSignIn(
			code,
			request.headers.get('user-agent'),
			clientIpHash(request),
		);
		setSessionCookie(cookies, sessionToken);
		await safeAudit({
			actorUserId: user.id,
			action: 'login.google_succeeded',
			entityType: 'user',
			entityId: user.id,
			ipHash: clientIpHash(request),
		});
		return redirect('/account', 302);
	} catch (err) {
		console.error('[api/auth/google/callback] sign-in failed', err);
		if (isDbNotReadyError(err)) {
			return redirect('/login?error=accounts-setup', 302);
		}
		return redirect('/login?error=google-failed', 302);
	}
};
