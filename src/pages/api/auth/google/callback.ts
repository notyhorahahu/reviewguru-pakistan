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
import { apiLogFields, getRequestId } from '../../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../../lib/logger';

export const GET: APIRoute = async ({ url, cookies, request, redirect, locals }) => {
	// Declared here (not inside try) so the early-return branches below
	// can log too.
	const requestId = getRequestId(locals);
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const storedState = cookies.get('rgp_oauth_state')?.value;
	cookies.delete('rgp_oauth_state', { path: '/' });

	if (url.searchParams.get('error')) {
		logWarn(
			'auth.google_denied',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				reason: 'user_denied',
			}),
		);
		return redirect('/login?error=google-denied', 302);
	}
	if (!code || !state || !validateCsrfToken(state, storedState)) {
		logWarn(
			'auth.google_state_mismatch',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				reason: !code || !state ? 'missing_code_or_state' : 'state_mismatch',
			}),
		);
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
		logInfo(
			'auth.google_login_succeeded',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				userId: user.id,
				ipHash: clientIpHash(request),
			}),
		);
		return redirect('/account', 302);
	} catch (err) {
		logWarn(
			'auth.google_login_failed',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
			}),
			err,
		);
		if (isDbNotReadyError(err)) {
			return redirect('/login?error=accounts-setup', 302);
		}
		return redirect('/login?error=google-failed', 302);
	}
};
