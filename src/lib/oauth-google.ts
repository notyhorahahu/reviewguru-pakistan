// ReviewGuru Pakistan — Google OAuth (review-post sign-in ONLY).
//
// The original ReviewGuru.lk has NO login/register/admin section: a
// visitor writes a review and signs in with Google AT POST TIME, only
// to prove they are a real person. That is the ONLY thing Google
// sign-in is for here. There is no user account, no session, no
// /login page — the callback sets a short-lived SIGNED reviewer
// cookie (`rgp_reviewer`) carrying the Google-verified name + email,
// and POST /api/reviews accepts it as the reviewer's identity. The
// cookie is HMAC-signed with GOOGLE_CLIENT_SECRET (a server secret,
// never exposed) so a visitor cannot forge a name or email.
//
// FULL implementation of the OAuth 2.0 authorization-code flow:
//   GET /api/auth/google?next=/write-review/{slug}
//     -> redirect to accounts.google.com
//   GET /api/auth/google/callback
//     -> validate state + code, exchange for tokens, fetch the Google
//        profile, set the reviewer cookie, redirect back to `next`.
//
// HONEST LIMIT — this code only works when a Google OAuth client
// exists: nobody has created one yet (a Google Cloud Console action
// by the site owner — see docs/google-oauth-setup.md for the exact
// steps). When the env vars are missing, isGoogleOAuthConfigured()
// is false, the Google button is HIDDEN (never dead), and every
// function here throws a plain Error before touching Google. No
// sign-in is ever faked.
//
// Env vars (Vercel project env vars in production, .env locally):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
// The redirect URI must be registered in the Google Cloud Console
// EXACTLY (including https + trailing path): the callback URL is
//   https://reviewguru-pakistan.vercel.app/api/auth/google/callback

import { createHmac, timingSafeEqual } from 'node:crypto';
import { generateToken, hashToken } from './security';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

/** Name of the signed reviewer-identity cookie (httpOnly). */
export const REVIEWER_COOKIE_NAME = 'rgp_reviewer';

/** Reviewer identity lives 7 days — long enough to finish a review. */
export const REVIEWER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function env(name: string): string | undefined {
	return process.env[name] ?? (import.meta.env as Record<string, string | undefined>)[name];
}

export function isGoogleOAuthConfigured(): boolean {
	return Boolean(
		env('GOOGLE_CLIENT_ID') && env('GOOGLE_CLIENT_SECRET') && env('GOOGLE_REDIRECT_URI'),
	);
}

function requireGoogleConfig(): {
	clientId: string;
	clientSecret: string;
	redirectUri: string;
} {
	const clientId = env('GOOGLE_CLIENT_ID');
	const clientSecret = env('GOOGLE_CLIENT_SECRET');
	const redirectUri = env('GOOGLE_REDIRECT_URI');
	if (!clientId || !clientSecret || !redirectUri) {
		throw new Error(
			'Google sign-in is not set up yet: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI are missing. See docs/google-oauth-setup.md.',
		);
	}
	return { clientId, clientSecret, redirectUri };
}

/** Authorization URL the user is redirected to (state = CSRF token). */
export function getGoogleAuthUrl(state: string): string {
	const { clientId, redirectUri } = requireGoogleConfig();
	const params = new URLSearchParams({
		client_id: clientId,
		redirect_uri: redirectUri,
		response_type: 'code',
		scope: 'openid email profile',
		access_type: 'online',
		prompt: 'select_account',
		state,
	});
	return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export interface GoogleTokens {
	accessToken: string;
	idToken?: string;
}

/** Exchange the authorization code for tokens (server-to-server). */
export async function exchangeCodeForTokens(code: string): Promise<GoogleTokens> {
	const { clientId, clientSecret, redirectUri } = requireGoogleConfig();
	const res = await fetch(GOOGLE_TOKEN_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			code,
			client_id: clientId,
			client_secret: clientSecret,
			redirect_uri: redirectUri,
			grant_type: 'authorization_code',
		}),
	});
	if (!res.ok) {
		throw new Error(`Google token exchange failed (HTTP ${res.status}).`);
	}
	const data = (await res.json()) as {
		access_token?: string;
		id_token?: string;
		error?: string;
	};
	if (!data.access_token) {
		throw new Error('Google did not return an access token.');
	}
	return { accessToken: data.access_token, idToken: data.id_token };
}

export interface GoogleProfile {
	sub: string;
	email: string;
	emailVerified: boolean;
	name: string | null;
	picture: string | null;
}

/** Fetch the Google profile for an access token. */
export async function getGoogleUserProfile(accessToken: string): Promise<GoogleProfile> {
	const res = await fetch(GOOGLE_USERINFO_URL, {
		headers: { authorization: `Bearer ${accessToken}` },
	});
	if (!res.ok) {
		throw new Error(`Google userinfo lookup failed (HTTP ${res.status}).`);
	}
	const data = (await res.json()) as {
		sub?: string;
		email?: string;
		email_verified?: boolean;
		name?: string;
		picture?: string;
	};
	if (!data.sub || !data.email) {
		throw new Error('Google did not return an id and email for this account.');
	}
	return {
		sub: data.sub,
		email: data.email.trim().toLowerCase(),
		emailVerified: data.email_verified === true,
		name: data.name ?? null,
		picture: data.picture ?? null,
	};
}

// ---------------------------------------------------------------------------
// Reviewer identity — signed cookie, no account, no session
// ---------------------------------------------------------------------------

export interface ReviewerIdentity {
	/** Google `sub` — stable per Google account, never shown publicly. */
	sub: string;
	/** Display name from the Google profile. */
	name: string;
	/** Google-verified email (used only for the Verified badge + dedup). */
	email: string;
	/** True when Google says the email is verified. */
	emailVerified: boolean;
	/** Expiry, epoch ms. */
	exp: number;
}

function reviewerHmacKey(): string {
	// GOOGLE_CLIENT_SECRET is the server secret already required for
	// OAuth; reusing it as the HMAC key avoids a second env var.
	return requireGoogleConfig().clientSecret;
}

function signPayload(payload: string): string {
	return createHmac('sha256', reviewerHmacKey()).update(payload, 'utf8').digest('base64url');
}

/**
 * Build the signed `rgp_reviewer` cookie value for a Google profile.
 * The reviewer name falls back to the email local-part, as the old
 * account code did — a review always has a real display name.
 */
export function signReviewerIdentity(profile: GoogleProfile): string {
	const identity: ReviewerIdentity = {
		sub: profile.sub,
		name:
			profile.name?.trim() ||
			profile.email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() ||
			'ReviewGuru user',
		email: profile.email.trim().toLowerCase(),
		emailVerified: profile.emailVerified,
		exp: Date.now() + REVIEWER_TTL_MS,
	};
	const payload = Buffer.from(JSON.stringify(identity), 'utf8').toString('base64url');
	return `${payload}.${signPayload(payload)}`;
}

/**
 * Verify a `rgp_reviewer` cookie value. Returns the identity, or null
 * when the cookie is missing, expired, malformed or forged. Never
 * throws — callers treat null as "not signed in with Google".
 */
export function verifyReviewerIdentity(
	cookieValue: string | null | undefined,
): ReviewerIdentity | null {
	try {
		if (!cookieValue) return null;
		const [payload, signature] = cookieValue.split('.');
		if (!payload || !signature) return null;
		const expected = signPayload(payload);
		const a = Buffer.from(signature, 'utf8');
		const b = Buffer.from(expected, 'utf8');
		if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
		const parsed = JSON.parse(
			Buffer.from(payload, 'base64url').toString('utf8'),
		) as ReviewerIdentity;
		if (
			typeof parsed.sub !== 'string' ||
			typeof parsed.name !== 'string' ||
			typeof parsed.email !== 'string' ||
			typeof parsed.exp !== 'number' ||
			parsed.exp <= Date.now() ||
			parsed.name.trim().length === 0
		) {
			return null;
		}
		return {
			...parsed,
			name: parsed.name.slice(0, 80),
			emailVerified: parsed.emailVerified === true,
		};
	} catch {
		return null;
	}
}

/** State token for the OAuth redirect (stored in a short-lived cookie). */
export function generateOAuthState(): string {
	return generateToken();
}

export function hashOAuthState(state: string): string {
	return hashToken(state);
}

/**
 * A `next` URL is only honoured when it is a same-site relative path
 * to a write-review page (the only place Google sign-in starts).
 * Everything else falls back to /browse — never an open redirect.
 */
export function safeOAuthNext(next: string | null | undefined): string {
	if (typeof next === 'string' && next.startsWith('/write-review/')) {
		const slug = next.slice('/write-review/'.length).split(/[?#]/)[0] ?? '';
		if (/^[a-z0-9][a-z0-9-]*$/.test(slug)) return `/write-review/${slug}`;
	}
	return '/browse';
}
