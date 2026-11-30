// ReviewGuru Pakistan — auth library (Phases 4+5 foundation).
//
// What this module is: the DB + pure-function layer that the future
// API routes (/api/auth/*) and pages build on. It creates NO routes
// and NO pages itself, and it sets NO cookies — the API-route worker
// does that (see docs/auth-foundation.md for the exact contract).
//
// SECURITY INVARIANTS (do not weaken these without a design review):
// * Passwords are hashed with Node's built-in crypto.scrypt, NOT
//   stored, NOT logged, NOT returned. bcryptjs was checked and is
//   NOT a dependency (package.json + node_modules, 30 Nov 2026), so
//   scrypt was chosen over adding a new dependency: zero install,
//   no new supply-chain surface, OWASP-accepted KDF. Config:
//   N=16384, r=8, p=1, 32-byte salt, 64-byte key. Stored format:
//   `scrypt$v1$16384$8$1$<salt-hex>$<hash-hex>`.
// * Session / verification / reset tokens: crypto.randomBytes(32),
//   base64url. Only the SHA-256 hash is ever stored. The raw token
//   is returned ONCE to the caller and never stored or logged.
// * IPs are never stored raw — only SHA-256 hashes (hashIp).
// * Every SQL statement here is parameterised ($1, $2, ...). Never
//   interpolate user input into SQL text.
// * All DB access goes through src/lib/db.ts query() — no other
//   file imports 'pg' directly (project convention, Phase 1 §4.4).

import {
	createHash,
	randomBytes,
	scryptSync,
	timingSafeEqual,
} from 'node:crypto';
import type { AstroCookies } from 'astro';
import { query } from './db';
import {
	validateDisplayName,
	validateEmail,
	validatePassword,
} from './validation';

// ---------------------------------------------------------------------------
// Constants (exported — the API-route worker needs these exact values)
// ---------------------------------------------------------------------------

/** Name of the session cookie. */
export const SESSION_COOKIE_NAME = 'rgp_session';
/** Name of the double-submit CSRF cookie. */
export const CSRF_COOKIE_NAME = 'rgp_csrf';

/** Sessions live 7 days from creation. */
export const SESSION_TTL_DAYS = 7;
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
/** Email verification links live 24 hours. */
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
/** Password reset links live 1 hour. */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

/**
 * Lockout policy: 5 consecutive failed logins (since the last
 * successful login) lock the account for 15 minutes. See
 * recordFailedLogin / isLockedOut. Mirrors the Rozgar pattern.
 */
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

export const USER_ROLES = [
	'customer',
	'business_owner',
	'moderator',
	'admin',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export function isValidRole(role: string): role is UserRole {
	return (USER_ROLES as readonly string[]).includes(role);
}

// ---------------------------------------------------------------------------
// Types + errors
// ---------------------------------------------------------------------------

/** The safe public shape of a user. NEVER includes password_hash. */
export interface PublicUser {
	id: string;
	email: string;
	displayName: string;
	role: UserRole;
	emailVerifiedAt: Date | null;
	createdAt: Date;
}

/** Internal row shape (includes the hash). Never returned to clients. */
export interface UserWithHash extends PublicUser {
	passwordHash: string | null;
}

/** Row shape exactly as pg returns it (snake_case columns). */
interface UserRow {
	id: string;
	email: string;
	display_name: string;
	password_hash: string | null;
	role: string;
	email_verified_at: Date | null;
	created_at: Date;
}

export type AuthErrorCode =
	| 'unauthenticated'
	| 'forbidden'
	| 'validation'
	| 'duplicate_email'
	| 'invalid_credentials'
	| 'locked_out'
	| 'invalid_token'
	| 'weak_password'
	| 'invalid_email';

/** Typed error for auth failures. API routes map code -> HTTP status. */
export class AuthError extends Error {
	readonly code: AuthErrorCode;
	readonly status: number;

	constructor(code: AuthErrorCode, message: string, status: number) {
		super(message);
		this.name = 'AuthError';
		this.code = code;
		this.status = status;
	}
}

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

function mapUserRowWithHash(row: UserRow): UserWithHash {
	return { ...mapUserRow(row), passwordHash: row.password_hash };
}

const USER_COLUMNS =
	'id, email, display_name, password_hash, role, email_verified_at, created_at';

/** True when a pg error is a unique-constraint violation (code 23505). */
function isUniqueViolation(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		'code' in err &&
		(err as { code: unknown }).code === '23505'
	);
}

// ---------------------------------------------------------------------------
// Password hashing — crypto.scrypt (see header note for why, not bcrypt)
// ---------------------------------------------------------------------------

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALTLEN = 32;

/** Hash a plaintext password. Returns `scrypt$v1$N$r$p$salt$hash`. */
export function hashPassword(password: string): string {
	const salt = randomBytes(SCRYPT_SALTLEN);
	const hash = scryptSync(password, salt, SCRYPT_KEYLEN, {
		N: SCRYPT_N,
		r: SCRYPT_R,
		p: SCRYPT_P,
	});
	return `scrypt$v1$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/**
 * Verify a password against a stored `scrypt$v1$...` hash.
 * Constant-time comparison via timingSafeEqual. Returns false for
 * malformed hashes, out-of-range parameters, or a null hash — never
 * throws on attacker-controlled input.
 */
export function verifyPasswordHash(password: string, storedHash: string | null): boolean {
	if (!storedHash) return false;
	try {
		const parts = storedHash.split('$');
		if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== 'v1') {
			return false;
		}
		const n = Number(parts[2]);
		const r = Number(parts[3]);
		const p = Number(parts[4]);
		// Bound the parameters before running scrypt: a stored hash
		// with a huge N would otherwise be a CPU/memory DoS vector.
		if (
			!Number.isInteger(n) ||
			!Number.isInteger(r) ||
			!Number.isInteger(p) ||
			n < 1024 ||
			n > 1 << 20 ||
			(n & (n - 1)) !== 0 ||
			r < 1 ||
			r > 8 ||
			p < 1 ||
			p > 8
		) {
			return false;
		}
		const salt = Buffer.from(parts[5], 'hex');
		const expected = Buffer.from(parts[6], 'hex');
		if (salt.length !== SCRYPT_SALTLEN || expected.length !== SCRYPT_KEYLEN) {
			return false;
		}
		const actual = scryptSync(password, salt, SCRYPT_KEYLEN, { N: n, r, p });
		return timingSafeEqual(actual, expected);
	} catch {
		return false;
	}
}

// Dummy hash used only to keep timing similar when an account has no
// password (Google-only) or the email does not exist. It is generated
// once, lazily — it is NOT a real credential and must never be stored.
let dummyHash: string | null = null;
function getDummyHash(): string {
	if (!dummyHash) dummyHash = hashPassword('rgp-dummy-password-never-matches');
	return dummyHash;
}

/**
 * Verify a password for a user row. Google-only accounts (NULL hash)
 * always fail, but still run a dummy scrypt so the timing does not
 * reveal whether the account has a password.
 */
export function verifyPassword(
	user: { passwordHash: string | null },
	password: string,
): boolean {
	if (!user.passwordHash) {
		verifyPasswordHash(password, getDummyHash());
		return false;
	}
	return verifyPasswordHash(password, user.passwordHash);
}

// ---------------------------------------------------------------------------
// Tokens + IP hashing (pure)
// ---------------------------------------------------------------------------

/** 32 random bytes, base64url. The raw token — handle like a password. */
export function generateToken(): string {
	return randomBytes(32).toString('base64url');
}

/** SHA-256 hex of a token. This is what is stored in the DB. */
export function hashToken(token: string): string {
	return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * SHA-256 hex of an IP address. Pass the result (never the raw IP)
 * as `ipHash` to session / audit functions. Returns null for a
 * missing IP.
 */
export function hashIp(ip: string | null | undefined): string | null {
	if (!ip || ip.trim().length === 0) return null;
	return createHash('sha256').update(ip.trim(), 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface CreateUserInput {
	email: string;
	password: string;
	displayName: string;
	role?: UserRole;
}

/**
 * Create a user. Validates email + password + display name, lowercases
 * the email, rejects a duplicate email with a 409 AuthError, hashes
 * the password, inserts the row. Returns the user WITHOUT the hash.
 * (Google-only accounts are created by the OAuth worker with a NULL
 * password — that path does not use this function.)
 */
export async function createUser(input: CreateUserInput): Promise<PublicUser> {
	const email = input.email.trim().toLowerCase();
	const emailCheck = validateEmail(email);
	if (!emailCheck.ok) {
		throw new AuthError('invalid_email', emailCheck.errors[0], 400);
	}
	const passwordCheck = validatePassword(input.password);
	if (!passwordCheck.ok) {
		throw new AuthError('weak_password', passwordCheck.errors[0], 400);
	}
	const nameCheck = validateDisplayName(input.displayName);
	if (!nameCheck.ok) {
		throw new AuthError('validation', nameCheck.errors[0], 400);
	}
	const role: UserRole = input.role ?? 'customer';
	if (!isValidRole(role)) {
		throw new AuthError('validation', 'Invalid role.', 400);
	}

	const existing = await query<{ id: string }>(
		'SELECT id FROM users WHERE email = $1',
		[email],
	);
	if (existing.rows.length > 0) {
		throw new AuthError(
			'duplicate_email',
			'An account with this email already exists.',
			409,
		);
	}

	const passwordHash = hashPassword(input.password);
	try {
		const res = await query<UserRow>(
			`INSERT INTO users (email, password_hash, display_name, role)
			 VALUES ($1, $2, $3, $4)
			 RETURNING ${USER_COLUMNS}`,
			[email, passwordHash, input.displayName.trim(), role],
		);
		return mapUserRow(res.rows[0]);
	} catch (err) {
		// Race: two signups for the same email at once. Same generic error.
		if (isUniqueViolation(err)) {
			throw new AuthError(
				'duplicate_email',
				'An account with this email already exists.',
				409,
			);
		}
		throw err;
	}
}

/** Fetch a user by email INCLUDING the password hash (login flow only). */
export async function getUserByEmail(email: string): Promise<UserWithHash | null> {
	const normalized = email.trim().toLowerCase();
	const res = await query<UserRow>(
		`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`,
		[normalized],
	);
	return res.rows.length > 0 ? mapUserRowWithHash(res.rows[0]) : null;
}

/** Fetch a user by id INCLUDING the password hash. */
export async function getUserById(id: string): Promise<UserWithHash | null> {
	const res = await query<UserRow>(
		`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
		[id],
	);
	return res.rows.length > 0 ? mapUserRowWithHash(res.rows[0]) : null;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface CreatedSession {
	/** The RAW token — return it to the caller ONCE (sets the cookie). Never store it. */
	token: string;
	sessionId: string;
	expiresAt: Date;
}

/**
 * Create a session (7-day expiry). Returns the raw token once —
 * the API route sets it as the `rgp_session` cookie and must never
 * persist or log the raw value.
 */
export async function createSession(
	userId: string,
	userAgent: string | null,
	ipHash: string | null,
): Promise<CreatedSession> {
	const token = generateToken();
	const tokenHash = hashToken(token);
	const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
	const res = await query<{ id: string }>(
		`INSERT INTO sessions (user_id, token_hash, expires_at, user_agent, ip_hash)
		 VALUES ($1, $2, $3, $4, $5)
		 RETURNING id`,
		[userId, tokenHash, expiresAt, userAgent, ipHash],
	);
	return { token, sessionId: res.rows[0].id, expiresAt };
}

/**
 * Look up the user for an already-hashed token. Returns null for an
 * unknown, expired, or deactivated-account session. Refreshes
 * last_seen_at (a failure to refresh must not fail the lookup).
 */
export async function getSessionUser(tokenHash: string): Promise<PublicUser | null> {
	// BUGFIX (Phase 9, found by test-journey-db.mjs): USER_COLUMNS is
	// unqualified, and BOTH sessions and users have `id` and
	// `created_at` — on real Postgres this query died with 42702
	// "column reference id is ambiguous", so EVERY authenticated
	// request (getCurrentUser -> getSessionByToken -> here) failed.
	// The user columns must be qualified with `u.`.
	const res = await query<UserRow>(
		`SELECT u.id, u.email, u.display_name, u.password_hash, u.role,
		        u.email_verified_at, u.created_at
		 FROM sessions s
		 JOIN users u ON u.id = s.user_id
		 WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active = true`,
		[tokenHash],
	);
	if (res.rows.length === 0) return null;
	try {
		await query(
			'UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1',
			[tokenHash],
		);
	} catch (err) {
		console.error('[auth] failed to refresh session last_seen_at', err);
	}
	return mapUserRow(res.rows[0]);
}

/** Hash the raw cookie token, then look the session up. */
export async function getSessionByToken(rawToken: string): Promise<PublicUser | null> {
	if (!rawToken) return null;
	return getSessionUser(hashToken(rawToken));
}

/** Delete one session by its token HASH (log out one device). */
export async function destroySession(tokenHash: string): Promise<void> {
	await query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}

/** Convenience: delete one session by its RAW token. */
export async function destroySessionByToken(rawToken: string): Promise<void> {
	if (!rawToken) return;
	await destroySession(hashToken(rawToken));
}

/** Delete every session for a user (log out everywhere). */
export async function destroyAllSessionsForUser(userId: string): Promise<void> {
	await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

// ---------------------------------------------------------------------------
// Failed logins + lockout
// ---------------------------------------------------------------------------

/**
 * Record a failed login for an email. Increments the counter; on the
 * 5th consecutive failure (since the last success) sets a 15-minute
 * lockout. Unknown emails have no row, so nothing is stored for
 * them — that is deliberate (no account to lock), and it is also why
 * the login route must behave IDENTICALLY for unknown emails: run a
 * dummy password verify (same timing) and return the same generic
 * "Invalid email or password" error, so an attacker cannot tell
 * whether the email exists. The per-instance in-memory limiter
 * (authAttemptsLimiter, keyed by ip-hash + email) is the throttle
 * for unknown emails. See docs/auth-foundation.md.
 */
export async function recordFailedLogin(email: string): Promise<void> {
	const normalized = email.trim().toLowerCase();
	const lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
	await query(
		`UPDATE users
		 SET failed_login_attempts = failed_login_attempts + 1,
		     locked_until = CASE
		       WHEN failed_login_attempts + 1 >= $2 THEN $3
		       ELSE locked_until
		     END
		 WHERE email = $1`,
		[normalized, MAX_FAILED_LOGIN_ATTEMPTS, lockedUntil],
	);
}

/**
 * True while the account is inside its 15-minute lockout. If a
 * previous lockout has expired, the stale counter is cleared here
 * (lazy reset) so a single later typo does not instantly re-lock
 * the account. Unknown emails are never locked out (see above).
 */
export async function isLockedOut(email: string): Promise<boolean> {
	const normalized = email.trim().toLowerCase();
	const res = await query<{
		locked_until: Date | null;
		failed_login_attempts: number;
	}>('SELECT locked_until, failed_login_attempts FROM users WHERE email = $1', [
		normalized,
	]);
	if (res.rows.length === 0) return false;
	const row = res.rows[0];
	if (row.locked_until && row.locked_until > new Date()) return true;
	if (row.failed_login_attempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
		await resetFailedLogins(normalized);
	}
	return false;
}

/** Clear the failure counter + lockout (call on successful login). */
export async function resetFailedLogins(email: string): Promise<void> {
	const normalized = email.trim().toLowerCase();
	await query(
		'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE email = $1',
		[normalized],
	);
}

// ---------------------------------------------------------------------------
// Email verification tokens (24h, single-use)
// ---------------------------------------------------------------------------

/**
 * Create an email-verification token. Returns the RAW token once —
 * the caller emails it inside the verification link and never
 * stores or logs the raw value.
 */
export async function createEmailVerificationToken(userId: string): Promise<string> {
	const token = generateToken();
	const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);
	await query(
		`INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
		 VALUES ($1, $2, $3)`,
		[userId, hashToken(token), expiresAt],
	);
	return token;
}

/**
 * Verify a raw email-verification token. Single-use: the token row
 * is claimed atomically (used_at set only if still unused and
 * unexpired), so a replayed link fails. On success marks the user
 * verified and returns the user; otherwise returns null.
 */
export async function verifyEmailToken(rawToken: string): Promise<PublicUser | null> {
	const claimed = await query<{ user_id: string }>(
		`UPDATE email_verification_tokens
		 SET used_at = now()
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING user_id`,
		[hashToken(rawToken)],
	);
	if (claimed.rows.length === 0) return null;
	const res = await query<UserRow>(
		`UPDATE users SET email_verified_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
		[claimed.rows[0].user_id],
	);
	return res.rows.length > 0 ? mapUserRow(res.rows[0]) : null;
}

// ---------------------------------------------------------------------------
// Password reset tokens (1h, single-use)
// ---------------------------------------------------------------------------

/** Create a password-reset token. Returns the RAW token once. */
export async function createPasswordResetToken(userId: string): Promise<string> {
	const token = generateToken();
	const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
	await query(
		`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
		 VALUES ($1, $2, $3)`,
		[userId, hashToken(token), expiresAt],
	);
	return token;
}

/**
 * Check a raw reset token WITHOUT consuming it (so the reset page
 * can show "link valid / expired" before the user types a password).
 * Returns the user id, or null when unknown / used / expired.
 */
export async function verifyPasswordResetToken(rawToken: string): Promise<string | null> {
	const res = await query<{ user_id: string }>(
		`SELECT user_id FROM password_reset_tokens
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
		[hashToken(rawToken)],
	);
	return res.rows.length > 0 ? res.rows[0].user_id : null;
}

/**
 * Reset a password with a raw token. Validates the new password,
 * claims the token atomically (single-use), sets the new hash,
 * clears the failed-login counter, and destroys ALL sessions for
 * the user (every device is logged out — the reset may mean the
 * account was compromised). Returns the user, or null when the
 * token is unknown / used / expired.
 */
export async function resetPasswordWithToken(
	rawToken: string,
	newPassword: string,
): Promise<PublicUser | null> {
	const passwordCheck = validatePassword(newPassword);
	if (!passwordCheck.ok) {
		throw new AuthError('weak_password', passwordCheck.errors[0], 400);
	}
	const claimed = await query<{ user_id: string }>(
		`UPDATE password_reset_tokens
		 SET used_at = now()
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING user_id`,
		[hashToken(rawToken)],
	);
	if (claimed.rows.length === 0) return null;
	const userId = claimed.rows[0].user_id;
	const res = await query<UserRow>(
		`UPDATE users
		 SET password_hash = $2, failed_login_attempts = 0, locked_until = NULL
		 WHERE id = $1
		 RETURNING ${USER_COLUMNS}`,
		[userId, hashPassword(newPassword)],
	);
	if (res.rows.length === 0) return null;
	await destroyAllSessionsForUser(userId);
	return mapUserRow(res.rows[0]);
}

// ---------------------------------------------------------------------------
// Guards + audit log + current user + CSRF
// ---------------------------------------------------------------------------

/**
 * Guard for API routes. Throws AuthError 401 when there is no user,
 * 403 when the user's role is not in `roles`. Returns the user so
 * routes can write `const user = requireRole(currentUser, 'admin')`.
 */
export function requireRole(
	user: PublicUser | null | undefined,
	...roles: UserRole[]
): PublicUser {
	if (!user) {
		throw new AuthError('unauthenticated', 'Sign in required.', 401);
	}
	if (!roles.includes(user.role)) {
		throw new AuthError(
			'forbidden',
			'You do not have permission to do that.',
			403,
		);
	}
	return user;
}

/** Same as requireRole with no role restriction — just "signed in". */
export function requireAuth(user: PublicUser | null | undefined): PublicUser {
	if (!user) {
		throw new AuthError('unauthenticated', 'Sign in required.', 401);
	}
	return user;
}

export interface AuditLogInput {
	/** Null = anonymous / system action (e.g. failed login, unknown email). */
	actorUserId?: string | null;
	action: string;
	entityType?: string | null;
	entityId?: string | null;
	/**
	 * JSON-safe extra context. NEVER put passwords, tokens, raw IPs,
	 * or any other secret in here — audit rows are read by moderators.
	 */
	details?: Record<string, unknown> | null;
	ipHash?: string | null;
}

/** Insert an audit row. Never logs secrets (see AuditLogInput). */
export async function auditLog(input: AuditLogInput): Promise<void> {
	if (!input.action || input.action.trim().length === 0) {
		throw new Error('auditLog: action is required.');
	}
	await query(
		`INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_hash)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		[
			input.actorUserId ?? null,
			input.action.trim(),
			input.entityType ?? null,
			input.entityId ?? null,
			input.details ? JSON.stringify(input.details) : null,
			input.ipHash ?? null,
		],
	);
}

/**
 * Read the current user from Astro cookies (the `rgp_session`
 * cookie). Returns null when there is no cookie or the session is
 * unknown / expired / deactivated. Use in pages and API routes:
 *   const user = await getCurrentUser(Astro.cookies);
 */
export async function getCurrentUser(
	cookies: AstroCookies,
): Promise<PublicUser | null> {
	const rawToken = cookies.get(SESSION_COOKIE_NAME)?.value;
	if (!rawToken) return null;
	return getSessionByToken(rawToken);
}

// ---------------------------------------------------------------------------
// CSRF — double-submit cookie pattern (small, self-contained)
// ---------------------------------------------------------------------------

/**
 * Generate a CSRF token. The API route sets it as the `rgp_csrf`
 * cookie (NOT httpOnly — the page script must read it) AND embeds
 * the same value in the form / fetch header; validateCsrfToken
 * compares the two. One token per session is enough; rotate on login.
 */
export function generateCsrfToken(): string {
	return randomBytes(32).toString('base64url');
}

/**
 * Constant-time comparison of the submitted token against the token
 * stored in the cookie. False for missing, empty, or length-mismatched
 * values (timingSafeEqual throws on unequal lengths — check first).
 */
export function validateCsrfToken(
	submitted: string | null | undefined,
	stored: string | null | undefined,
): boolean {
	if (!submitted || !stored) return false;
	const a = Buffer.from(submitted, 'utf8');
	const b = Buffer.from(stored, 'utf8');
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}
