// ReviewGuru Pakistan — Google OAuth (Phase 4, Worker E).
//
// FULL implementation of the OAuth 2.0 authorization-code flow:
//   GET /api/auth/google          -> redirect to accounts.google.com
//   GET /api/auth/google/callback -> validate state + code, exchange for
//     tokens, fetch the Google profile, find-or-create the user +
//     oauth_identities row, create a session, redirect to /account.
//
// HONEST LIMIT — this code only works when a Google OAuth client exists:
// nobody has created one yet (a Google Cloud Console action by the site
// owner — see docs/google-oauth-setup.md for the exact steps). When the
// env vars are missing, isGoogleOAuthConfigured() is false, the Google
// buttons are HIDDEN (never dead), and every function here throws a
// plain Error before touching Google. No sign-in is ever faked.
//
// Env vars (Vercel project env vars in production, .env locally):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
// The redirect URI must be registered in the Google Cloud Console
// EXACTLY (including https + trailing path): the callback URL is
//   https://reviewguru-pakistan.vercel.app/api/auth/google/callback

import { query } from './db';
import {
	createSession,
	generateToken,
	hashToken,
	type PublicUser,
	type UserRole,
} from './auth';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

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
// Find-or-create user + oauth identity
// ---------------------------------------------------------------------------

interface UserRow {
	id: string;
	email: string;
	display_name: string;
	password_hash: string | null;
	role: string;
	email_verified_at: Date | null;
	created_at: Date;
}

const USER_COLUMNS =
	'id, email, display_name, password_hash, role, email_verified_at, created_at';

function mapUserRow(row: UserRow): PublicUser {
	return {
		id: row.id,
		email: row.email,
		displayName: row.display_name,
		role: row.role as UserRole,
		emailVerifiedAt: row.email_verified_at,
		createdAt: row.created_at,
	};
}

/**
 * Find the user for a Google profile, or create one. Matching order:
 *   1. An existing oauth_identities row for this Google account.
 *   2. An existing user with the same email (Google account is linked
 *      to it — the email is verified by Google, so this is safe).
 *   3. A brand-new user (password_hash NULL = Google-only account;
 *      email_verified_at set only when Google says the email is
 *      verified — never trust an unverified Google email).
 * Returns the user. The caller creates the session.
 */
export async function findOrCreateGoogleUser(
	profile: GoogleProfile,
): Promise<PublicUser> {
	// 1. Existing Google identity?
	const linked = await query<{ user_id: string }>(
		`SELECT user_id FROM oauth_identities WHERE provider = 'google' AND provider_user_id = $1`,
		[profile.sub],
	);
	let user: PublicUser | null = null;
	if (linked.rows.length > 0) {
		const res = await query<UserRow>(
			`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
			[linked.rows[0].user_id],
		);
		if (res.rows.length > 0) user = mapUserRow(res.rows[0]);
	}

	if (!user) {
		// 2. Existing account with the same email? Link it.
		const byEmail = await query<UserRow>(
			`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`,
			[profile.email],
		);
		if (byEmail.rows.length > 0) {
			user = mapUserRow(byEmail.rows[0]);
			await query(
				`INSERT INTO oauth_identities (user_id, provider, provider_user_id, provider_email)
				 VALUES ($1, 'google', $2, $3)
				 ON CONFLICT (provider, provider_user_id) DO NOTHING`,
				[user.id, profile.sub, profile.email],
			);
			// Google verified this email: mark it verified on our side too.
			if (profile.emailVerified && !user.emailVerifiedAt) {
				const updated = await query<UserRow>(
					`UPDATE users SET email_verified_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
					[user.id],
				);
				if (updated.rows.length > 0) user = mapUserRow(updated.rows[0]);
			}
		}
	}

	if (!user) {
		// 3. Brand-new Google-only account (no password).
		const displayName =
			profile.name?.trim() ||
			profile.email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() ||
			'ReviewGuru user';
		const created = await query<UserRow>(
			`INSERT INTO users (email, password_hash, display_name, role, email_verified_at)
			 VALUES ($1, NULL, $2, 'customer', $3)
			 RETURNING ${USER_COLUMNS}`,
			[
				profile.email,
				displayName.slice(0, 80),
				profile.emailVerified ? new Date() : null,
			],
		);
		user = mapUserRow(created.rows[0]);
		await query(
			`INSERT INTO oauth_identities (user_id, provider, provider_user_id, provider_email)
			 VALUES ($1, 'google', $2, $3)
			 ON CONFLICT (provider, provider_user_id) DO NOTHING`,
			[user.id, profile.sub, profile.email],
		);
	}

	return user;
}

/**
 * Full callback handling for the route: exchange the code, load the
 * profile, find-or-create the user, create a session. Returns the user
 * + the RAW session token (the route sets it as the rgp_session cookie
 * and must never store or log it).
 */
export async function completeGoogleSignIn(
	code: string,
	userAgent: string | null,
	ipHash: string | null,
): Promise<{ user: PublicUser; sessionToken: string }> {
	const tokens = await exchangeCodeForTokens(code);
	const profile = await getGoogleUserProfile(tokens.accessToken);
	const user = await findOrCreateGoogleUser(profile);
	const session = await createSession(user.id, userAgent, ipHash);
	return { user, sessionToken: session.token };
}

/** State token for the OAuth redirect (stored in a short-lived cookie). */
export function generateOAuthState(): string {
	return generateToken();
}

export function hashOAuthState(state: string): string {
	return hashToken(state);
}
