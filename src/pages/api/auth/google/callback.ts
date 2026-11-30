// GET /api/auth/google/callback — finish Google sign-in at post time.
// Validates `state` against the cookie (CSRF on the OAuth round-trip),
// exchanges the code for tokens, loads the Google profile, and sets
// the signed reviewer cookie (`rgp_reviewer`) — no user row, no
// session, no account. The visitor is sent back to the write-review
// page they came from, where their saved draft is waiting. Any
// failure redirects back there with an honest error code the page
// explains — never a stack trace.
export const prerender = false;

import type { APIRoute } from 'astro';
import { validateCsrfToken } from '../../../../lib/security';
import {
	REVIEWER_COOKIE_NAME,
	REVIEWER_TTL_MS,
	exchangeCodeForTokens,
	getGoogleUserProfile,
	safeOAuthNext,
	signReviewerIdentity,
} from '../../../../lib/oauth-google';
import { clientIpHash } from '../../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../../lib/logger';

export const GET: APIRoute = async ({ url, cookies, request, redirect, locals }) => {
	// Declared here (not inside try) so the early-return branches below
	// can log too.
	const requestId = getRequestId(locals);
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const storedState = cookies.get('rgp_oauth_state')?.value;
	const next = safeOAuthNext(cookies.get('rgp_oauth_next')?.value);
	cookies.delete('rgp_oauth_state', { path: '/' });
	cookies.delete('rgp_oauth_next', { path: '/' });

	if (url.searchParams.get('error')) {
		logWarn(
			'auth.google_denied',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				reason: 'user_denied',
			}),
		);
		return redirect(`${next}?error=google-denied`, 302);
	}
	if (!code || !state || !validateCsrfToken(state, storedState)) {
		logWarn(
			'auth.google_state_mismatch',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				reason: !code || !state ? 'missing_code_or_state' : 'state_mismatch',
			}),
		);
		return redirect(`${next}?error=google-state`, 302);
	}

	try {
		const tokens = await exchangeCodeForTokens(code);
		const profile = await getGoogleUserProfile(tokens.accessToken);
		cookies.set(REVIEWER_COOKIE_NAME, signReviewerIdentity(profile), {
			path: '/',
			httpOnly: true,
			secure: import.meta.env.PROD,
			sameSite: 'lax',
			maxAge: Math.floor(REVIEWER_TTL_MS / 1000),
		});
		logInfo(
			'auth.google_signin_succeeded',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
				ipHash: clientIpHash(request),
			}),
		);
		return redirect(next, 302);
	} catch (err) {
		logWarn(
			'auth.google_signin_failed',
			apiLogFields('GET /api/auth/google/callback', requestId, {
				status: 302,
			}),
			err,
		);
		return redirect(`${next}?error=google-failed`, 302);
	}
};
