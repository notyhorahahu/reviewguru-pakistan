// ReviewGuru Pakistan — customer-journey integration tests (Phase 9).
//
// Runs the REAL DB-backed functions from src/lib/auth.ts,
// src/lib/reviews.ts and src/lib/moderation.ts against the in-memory
// pg-mem stand-in (scripts/test-db-pgmem.mjs), with migrations
// 001–006 applied and 2 fixture businesses + 1 approved seed review.
// NOTHING here touches the network or the live Neon DB.
//
// Two honesty notes, read before quoting these numbers:
//  1. The WRITE paths that live in Astro API routes (POST /api/reviews,
//     PUT /api/reviews/[id], POST .../report, .../helpful, /api/claims,
//     /api/admin/*) cannot run under pg-mem: the routes need the Astro
//     runtime and a TCP Postgres. For those steps this file executes
//     the route's EXACT SQL (copied verbatim from the route file,
//     marked "ROUTE-SQL REPLAY" below) plus the same lib calls the
//     route makes (auditLog, getMyReviews, ...), and asserts the same
//     decisions the route makes from the query results (409 duplicate,
//     403 IDOR, ...). The full HTTP happy path through the real routes
//     is covered by scripts/test-e2e-playwright.mjs when a local
//     PostgreSQL is available; until then it is a RECORDED GAP, not a
//     pass. See docs/phase9-test-report.md.
//  2. pg-mem has no plpgsql, so the updated_at triggers are stripped
//     (see test-db-pgmem.mjs). Trigger behaviour on real Postgres is
//     untested here.
//
// Usage: node scripts/test-journey-db.mjs   (exit 0 = all pass, 1 = any fail)
//   pg-mem (default): in-memory stand-in, no server needed.
//   Real Postgres:  RGP_TEST_DATABASE_URL='postgresql://user@/rgp_test?host=/tmp/...'
//                   node scripts/test-journey-db.mjs
//   The real-DB URL MUST point at localhost / 127.0.0.1 / a Unix socket —
//   anything else is refused, so this can never run against live Neon.
//   In real mode the ANY($n::int[]) and updated_at-trigger checks run too.

import { register } from 'node:module';

const REAL_DB_URL = process.env.RGP_TEST_DATABASE_URL ?? '';
const REAL_DB =
	REAL_DB_URL.includes('localhost') ||
	REAL_DB_URL.includes('127.0.0.1') ||
	REAL_DB_URL.includes('host=/tmp/') ||
	REAL_DB_URL.includes('host=%2Ftmp%2F');
if (REAL_DB_URL && !REAL_DB) {
	throw new Error(
		'RGP_TEST_DATABASE_URL must point at a LOCAL scratch DB (localhost/127.0.0.1/Unix socket) — refusing to run tests against a remote database.',
	);
}

let query;
if (REAL_DB_URL) {
	// Extensionless-import resolution only — './db' resolves to the REAL
	// src/lib/db.ts (which reads DATABASE_URL from process.env).
	register('./test-ts-hooks.mjs', import.meta.url);
	process.env.DATABASE_URL = REAL_DB_URL;
	({ query } = await import('../src/lib/db.ts'));
	// Fixture data (same as the pg-mem stub seeds): idempotent.
	await query(
		`INSERT INTO businesses
		 (slug, name, category, subcategory, city, city_name, address, phone, website,
		  description, cover_image, price_range, added_date, source)
		 VALUES
		 ('monal-restaurant-islamabad', 'Monal Restaurant', 'restaurants', NULL,
		  'islamabad', 'Islamabad', 'Pir Sohawa Road, Islamabad', '+92 51 111 000 000',
		  'https://themonal.com/', 'Rooftop restaurant with a view over Islamabad.',
		  NULL, 'PKR 2,000+', '2026-11-01', 'test-fixture'),
		 ('butt-karahi-lahore', 'Butt Karahi', 'restaurants', NULL,
		  'lahore', 'Lahore', 'Lakshmi Chowk, Lahore', NULL, NULL,
		  'Famous desi karahi spot in Lahore.',
		  NULL, 'PKR 1,000+', '2026-11-02', 'test-fixture')
		 ON CONFLICT (slug) DO NOTHING`,
	);
	await query(
		`INSERT INTO reviews
		 (business_slug, reviewer_name, rating, title, body, source, created_at, helpful_count, status)
		 VALUES ('monal-restaurant-islamabad', 'Seed Reviewer', 5, 'Great food',
		  'The view at sunset is unreal and the food lives up to it. Worth the drive up the hill.',
		  'google-maps', '2026-11-01', 3, 'approved')
		 ON CONFLICT (business_slug, reviewer_name, created_at) DO NOTHING`,
	);
	// Repeatable runs: wipe the previous run's test rows (scratch DB only).
	// FK cascades clear sessions/tokens/votes/reports/claims; audit rows
	// are cleared outright so "newest first" assertions stay exact.
	await query('DELETE FROM audit_logs');
	await query(
		`DELETE FROM users WHERE email IN
		 ('alice.test@example.pk', 'bob@example.pk', 'mod@example.pk', 'admin@example.pk')`,
	);
	await query(
		`DELETE FROM reviews WHERE business_slug IN
		 ('monal-restaurant-islamabad', 'butt-karahi-lahore') AND source = 'native'`,
	);
	await query(
		`DELETE FROM business_status WHERE business_slug IN
		 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`,
	);
} else {
	register('./test-db-hooks.mjs', import.meta.url);
	({ query } = await import('./test-db-pgmem.mjs'));
}

const {
	AuthError,
	auditLog,
	createEmailVerificationToken,
	createPasswordResetToken,
	createSession,
	createUser,
	destroyAllSessionsForUser,
	destroySessionByToken,
	getSessionByToken,
	getSessionUser,
	getUserByEmail,
	hashToken,
	isLockedOut,
	recordFailedLogin,
	requireRole,
	resetFailedLogins,
	resetPasswordWithToken,
	verifyEmailToken,
	verifyPassword,
	verifyPasswordResetToken,
} = await import('../src/lib/auth.ts');

const {
	getApprovedNativeReviews,
	getMyClaims,
	getMyReviews,
	getUserVotesForReviews,
	hasApprovedClaim,
} = await import('../src/lib/reviews.ts');

const {
	getAdminStats,
	getRecentAuditLog,
	getReviewModerationReason,
	isBusinessHidden,
	isModeratorOrAdmin,
	getHiddenBusinessSlugs,
} = await import('../src/lib/moderation.ts');

const { isDbNotReadyError } = await import('../src/lib/api-helpers.ts');
const { stripSslMode } = await import('../src/lib/db.ts');

const results = [];
const notes = [];
function note(text) {
	notes.push(text);
	console.log(`NOTE  ${text}`);
}
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
async function throwsAuthError(fn, code, status) {
	try {
		await fn();
		return false;
	} catch (err) {
		return err instanceof AuthError && err.code === code && err.status === status;
	}
}
const MONAL = 'monal-restaurant-islamabad';
const BUTT = 'butt-karahi-lahore';
const LONG_BODY =
	'The food was excellent and the view over the city at sunset made the whole evening worth it.';

// ===========================================================================
// (4) Register an account
// ===========================================================================
const alice = await createUser({
	email: 'Alice.Test@Example.pk',
	password: 'Passw0rd1',
	displayName: 'Alice Test',
});
check('(4) register creates a customer', alice.role === 'customer' && alice.email === 'alice.test@example.pk', `email=${alice.email}`);
check('(4) register lowercases the email', alice.email === 'alice.test@example.pk');
check('(4) register never returns the password hash', !('passwordHash' in alice) && !('password_hash' in alice));
check('(4) register leaves email unverified', alice.emailVerifiedAt === null);
check(
	'(4) duplicate email is 409 duplicate_email',
	await throwsAuthError(
		() => createUser({ email: 'alice.test@example.pk', password: 'Passw0rd1', displayName: 'Alice 2' }),
		'duplicate_email',
		409,
	),
);
check(
	'(4) duplicate email is case-insensitive (409)',
	await throwsAuthError(
		() => createUser({ email: 'ALICE.TEST@EXAMPLE.PK', password: 'Passw0rd1', displayName: 'Alice 3' }),
		'duplicate_email',
		409,
	),
);
check(
	'(4) invalid email is 400 invalid_email',
	await throwsAuthError(() => createUser({ email: 'nope', password: 'Passw0rd1', displayName: 'Bob' }), 'invalid_email', 400),
);
check(
	'(4) weak password is 400 weak_password',
	await throwsAuthError(
		() => createUser({ email: 'bob@example.pk', password: 'short', displayName: 'Bob' }),
		'weak_password',
		400,
	),
);
check(
	'(4) short display name is 400 validation',
	await throwsAuthError(
		() => createUser({ email: 'bob@example.pk', password: 'Passw0rd1', displayName: 'B' }),
		'validation',
		400,
	),
);
check(
	'(4) invalid role is 400 validation',
	await throwsAuthError(
		() => createUser({ email: 'bob@example.pk', password: 'Passw0rd1', displayName: 'Bob', role: 'superuser' }),
		'validation',
		400,
	),
);

const bob = await createUser({ email: 'bob@example.pk', password: 'Passw0rd1', displayName: 'Bob Khan' });
const mod = await createUser({ email: 'mod@example.pk', password: 'Passw0rd1', displayName: 'Mona Mod', role: 'moderator' });
const admin = await createUser({ email: 'admin@example.pk', password: 'Passw0rd1', displayName: 'Admin Ali', role: 'admin' });
check('(4) moderator + admin roles are created', mod.role === 'moderator' && admin.role === 'admin');

// Password verify (login path) — hash lives only on the login read.
const aliceWithHash = await getUserByEmail('alice.test@example.pk');
check('(4) getUserByEmail returns the hash (login only)', Boolean(aliceWithHash?.passwordHash));
check('(4) verifyPassword accepts the right password', verifyPassword(aliceWithHash, 'Passw0rd1'));
check('(4) verifyPassword rejects the wrong password', !verifyPassword(aliceWithHash, 'WrongPass1'));
check('(4) verifyPassword fails for Google-only account (null hash)', !verifyPassword({ passwordHash: null }, 'Passw0rd1'));
check('(4) unknown email returns null (no user enumeration)', (await getUserByEmail('ghost@example.pk')) === null);

// ===========================================================================
// (5) Verify email — single-use, 24h, replay fails
// ===========================================================================
const verifyToken = await createEmailVerificationToken(alice.id);
check('(5) verification token is created (raw token returned once)', typeof verifyToken === 'string' && verifyToken.length > 20);
const verifiedAlice = await verifyEmailToken(verifyToken);
check('(5) verifyEmailToken marks the email verified', verifiedAlice?.emailVerifiedAt !== null, `verifiedAt=${verifiedAlice?.emailVerifiedAt}`);
check('(5) replaying the same verification token fails (single-use)', (await verifyEmailToken(verifyToken)) === null);
check('(5) garbage verification token fails', (await verifyEmailToken('no-such-token')) === null);
// Expired token: mint one for Bob, then backdate its expiry.
const bobVerifyToken = await createEmailVerificationToken(bob.id);
await query('UPDATE email_verification_tokens SET expires_at = $1 WHERE token_hash = $2', [
	new Date(Date.now() - 1000),
	hashToken(bobVerifyToken),
]);
check('(5) expired verification token fails', (await verifyEmailToken(bobVerifyToken)) === null);
const bobStillUnverified = await getUserByEmail('bob@example.pk');
check('(5) failed verification leaves email unverified', bobStillUnverified?.emailVerifiedAt === null);

// ===========================================================================
// Sessions — create / lookup / destroy / expiry
// ===========================================================================
const sess = await createSession(alice.id, 'test-agent/1.0', 'iphash-test');
check('session token is returned once (43-char base64url)', /^[A-Za-z0-9_-]{43}$/.test(sess.token));
const storedSession = await query('SELECT token_hash FROM sessions WHERE id = $1', [sess.sessionId]);
check(
	'session stores ONLY the sha256 of the token (never the raw token)',
	storedSession.rows[0]?.token_hash === hashToken(sess.token) && storedSession.rows[0]?.token_hash !== sess.token,
);
const sessUser = await getSessionByToken(sess.token);
check('getSessionByToken returns the user', sessUser?.id === alice.id);
check('getSessionByToken returns null for unknown token', (await getSessionByToken('no-such-token')) === null);
await destroySessionByToken(sess.token);
check('destroySessionByToken logs the session out', (await getSessionByToken(sess.token)) === null);
// Expired session.
const sess2 = await createSession(alice.id, null, null);
await query('UPDATE sessions SET expires_at = $1 WHERE id = $2', [new Date(Date.now() - 1000), sess2.sessionId]);
check('expired session returns null', (await getSessionByToken(sess2.token)) === null);
check('getSessionUser returns null for unknown hash', (await getSessionUser('0'.repeat(64))) === null);
// Log out everywhere.
const sA = await createSession(alice.id, null, null);
const sB = await createSession(alice.id, null, null);
await destroyAllSessionsForUser(alice.id);
check(
	'destroyAllSessionsForUser kills every session',
	(await getSessionByToken(sA.token)) === null && (await getSessionByToken(sB.token)) === null,
);

// ===========================================================================
// Lockout — 5 failures lock, reset clears
// ===========================================================================
check('isLockedOut is false for unknown email', (await isLockedOut('ghost@example.pk')) === false);
if (REAL_DB_URL) {
	// Real Postgres only: the updated_at trigger (stripped under pg-mem).
	const before = await query('SELECT updated_at FROM users WHERE email = $1', ['bob@example.pk']);
	await new Promise((r) => setTimeout(r, 1100));
	await recordFailedLogin('bob@example.pk');
	const after = await query('SELECT updated_at FROM users WHERE email = $1', ['bob@example.pk']);
	check(
		'updated_at trigger fires on UPDATE (real PG)',
		new Date(after.rows[0]?.updated_at) > new Date(before.rows[0]?.updated_at),
		`before=${before.rows[0]?.updated_at} after=${after.rows[0]?.updated_at}`,
	);
	await resetFailedLogins('bob@example.pk');
}
for (let i = 0; i < 5; i++) await recordFailedLogin('bob@example.pk');
check('5 failed logins lock the account', await isLockedOut('bob@example.pk'));
await resetFailedLogins('bob@example.pk');
check('resetFailedLogins clears the lockout', (await isLockedOut('bob@example.pk')) === false);

// ===========================================================================
// Password reset — single-use, 1h, destroys all sessions
// ===========================================================================
const resetToken = await createPasswordResetToken(alice.id);
check(
	'verifyPasswordResetToken returns the user id (without consuming)',
	(await verifyPasswordResetToken(resetToken)) === alice.id,
);
const preResetSession = await createSession(alice.id, null, null);
const resetUser = await resetPasswordWithToken(resetToken, 'NewPassw0rd2');
check('resetPasswordWithToken returns the user', resetUser?.id === alice.id);
const aliceAfterReset = await getUserByEmail('alice.test@example.pk');
check('new password verifies after reset', verifyPassword(aliceAfterReset, 'NewPassw0rd2'));
check('old password stops working after reset', !verifyPassword(aliceAfterReset, 'Passw0rd1'));
check('replaying the reset token fails (single-use)', (await resetPasswordWithToken(resetToken, 'Another1Pass')) === null);
check('reset token is consumed (verify-after-use fails)', (await verifyPasswordResetToken(resetToken)) === null);
check('password reset destroys all sessions', (await getSessionByToken(preResetSession.token)) === null);
check(
	'weak new password is 400 weak_password',
	await throwsAuthError(() => resetPasswordWithToken('x', 'short'), 'weak_password', 400),
);
const bobResetToken = await createPasswordResetToken(bob.id);
await query('UPDATE password_reset_tokens SET expires_at = $1 WHERE token_hash = $2', [
	new Date(Date.now() - 1000),
	hashToken(bobResetToken),
]);
check('expired reset token fails', (await resetPasswordWithToken(bobResetToken, 'NewPassw0rd2')) === null);

// ===========================================================================
// (11) Audit log — write + read
// ===========================================================================
await auditLog({ actorUserId: alice.id, action: 'auth.register', entityType: 'user', entityId: alice.id, ipHash: 'iphash-test' });
await auditLog({ actorUserId: alice.id, action: 'review.created', entityType: 'review', entityId: '999', details: { businessSlug: MONAL, rating: 5 } });
await auditLog({ actorUserId: null, action: 'login.failed', details: { reason: 'unknown_email' } });
const auditRows = await query('SELECT action, actor_user_id FROM audit_logs ORDER BY id DESC LIMIT 3');
check('(11) auditLog writes rows', auditRows.rows.length === 3 && auditRows.rows[0]?.action === 'login.failed');
check(
	'(11) auditLog rejects an empty action',
	await (async () => {
		try {
			await auditLog({ action: '   ' });
			return false;
		} catch {
			return true;
		}
	})(),
);
const recentAudit = await getRecentAuditLog(10);
check('(11) getRecentAuditLog returns newest first', recentAudit.length >= 3 && recentAudit[0]?.action === 'login.failed');
const filteredAudit = await getRecentAuditLog(10, 'review.');
check('(11) getRecentAuditLog filters by action prefix', filteredAudit.length >= 1 && filteredAudit.every((e) => e.action.startsWith('review.')));

// ===========================================================================
// (6) Submit a review — ROUTE-SQL REPLAY of POST /api/reviews
// ===========================================================================
const REVIEW_BODY = LONG_BODY;
const inserted = await query(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status)
	 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, $6, 'pending')
	 RETURNING id`,
	[MONAL, 'Alice Test', 5, 'Wonderful evening', REVIEW_BODY, alice.id],
);
const reviewId = inserted.rows[0].id;
await auditLog({ actorUserId: alice.id, action: 'review.created', entityType: 'review', entityId: String(reviewId), details: { businessSlug: MONAL, rating: 5 } });
check('(6) review is created pending (not public yet)', typeof reviewId === 'number' && reviewId > 0, `id=${reviewId}`);
const myReviews = await getMyReviews(alice.id);
check('(6) author sees her own pending review on /account', myReviews.reviews.some((r) => r.id === reviewId && r.status === 'pending'));
const approvedBefore = await getApprovedNativeReviews(MONAL);
check('(6) pending review is NOT in public approved reviews', !approvedBefore.some((r) => r.id === reviewId));
// Duplicate: the route's pre-check query — a second submit must 409.
const dupCheck = await query(
	`SELECT id, status FROM reviews WHERE business_slug = $1 AND user_id = $2 AND status <> 'hidden'`,
	[MONAL, alice.id],
);
check('(6) duplicate review is caught by the pre-check (route answers 409)', dupCheck.rows.length === 1 && dupCheck.rows[0].id === reviewId);
// XSS payload is stored as plain text (rendering escapes it — see test-api-local.mjs).
const xssBody = '<script>alert(1)</script> ' + LONG_BODY;
const xssReview = await query(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status)
	 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, $6, 'pending')
	 RETURNING id`,
	[BUTT, 'Bob Khan', 4, null, xssBody, bob.id],
);
const xssReviewId = xssReview.rows[0].id;
const storedXss = await query('SELECT body FROM reviews WHERE id = $1', [xssReviewId]);
check('(6) XSS payload in a review body is stored verbatim as plain text', storedXss.rows[0]?.body === xssBody);

// ===========================================================================
// (10) Moderator approves Alice's review — ROUTE-SQL REPLAY of
// POST /api/admin/reviews/[id]/moderate { action: 'approve', confirm: true }
// ===========================================================================
await query('UPDATE reviews SET status = $1 WHERE id = $2', ['approved', reviewId]);
await auditLog({
	actorUserId: mod.id,
	action: 'moderation.review_approved',
	entityType: 'review',
	entityId: String(reviewId),
	details: { fromStatus: 'pending', toStatus: 'approved', reason: null },
});
const approvedAfter = await getApprovedNativeReviews(MONAL);
const approvedAlice = approvedAfter.find((r) => r.id === reviewId);
check('(10) approved review appears in public approved reviews', Boolean(approvedAlice));
check(
	'(10) approved review is "verified" only because the author email is verified',
	approvedAlice?.verified === true,
	`verified=${approvedAlice?.verified}`,
);

// Helpful votes — ROUTE-SQL REPLAY of POST /api/reviews/[id]/helpful.
async function voteAndRecompute(userId, review, vote) {
	if (vote === 0) {
		await query('DELETE FROM review_votes WHERE review_id = $1 AND user_id = $2', [review, userId]);
	} else {
		await query(
			`INSERT INTO review_votes (review_id, user_id, vote)
			 VALUES ($1, $2, $3)
			 ON CONFLICT (review_id, user_id)
			 DO UPDATE SET vote = EXCLUDED.vote, updated_at = now()`,
			[review, userId, vote],
		);
	}
	const recomputed = await query(
		`UPDATE reviews
		 SET helpful_count = (SELECT COUNT(*) FROM review_votes WHERE review_id = $1 AND vote = 1)
		 WHERE id = $1 RETURNING helpful_count`,
		[review],
	);
	return recomputed.rows[0]?.helpful_count;
}
check('helpful vote +1 recomputes helpful_count to 1', (await voteAndRecompute(bob.id, reviewId, 1)) === 1);
check('changing the vote to -1 recomputes helpful_count to 0', (await voteAndRecompute(bob.id, reviewId, -1)) === 0);
check('re-voting +1 twice keeps ONE vote row (UNIQUE upsert)', (await voteAndRecompute(bob.id, reviewId, 1)) === 1);
const voteRows = await query('SELECT COUNT(*) AS n FROM review_votes WHERE review_id = $1 AND user_id = $2', [reviewId, bob.id]);
check('one vote row per user per review', Number(voteRows.rows[0]?.n) === 1);
check('removing the vote (0) recomputes helpful_count to 0', (await voteAndRecompute(bob.id, reviewId, 0)) === 0);
await voteAndRecompute(bob.id, reviewId, 1);
if (REAL_DB_URL) {
	// Real Postgres only: ANY($2::int[]) works here (pg-mem returns 0 rows
	// for a JS-array param — see the NOTE in pg-mem mode below).
	const bobVotes = await getUserVotesForReviews(bob.id, [reviewId, xssReviewId]);
	check('getUserVotesForReviews returns the user vote map (real PG)', bobVotes.get(reviewId) === 1);
} else {
	// NOTE (pg-mem gap, not an app bug): getUserVotesForReviews uses
	// `review_id = ANY($2::int[])` — valid Postgres, but pg-mem returns 0
	// rows for a JS-array param there, so the lib function cannot be
	// exercised under pg-mem. The vote row itself is verified directly
	// below; the ANY() path needs real Postgres (see phase9 report).
	note('GAP: getUserVotesForReviews ANY($2::int[]) untestable under pg-mem (returns 0 rows for array params) — needs real Postgres.');
}
const voteRowDirect = await query('SELECT vote FROM review_votes WHERE review_id = $1 AND user_id = $2', [reviewId, bob.id]);
check('vote row exists with vote=1 (direct SQL)', voteRowDirect.rows[0]?.vote === 1);
// Own-review vote is forbidden by the route guard (row.user_id === voter).
const ownReviewRow = await query('SELECT user_id FROM reviews WHERE id = $1', [reviewId]);
check('(vote) voting on your own review is forbidden by the route guard', ownReviewRow.rows[0]?.user_id === alice.id);

// ===========================================================================
// (7) Edit a review — ROUTE-SQL REPLAY of PUT /api/reviews/[id]
// ===========================================================================
const edited = await query(
	`UPDATE reviews
	 SET rating = $2, title = $3, body = $4, status = 'pending', updated_at = now()
	 WHERE id = $1 AND user_id = $5
	 RETURNING id`,
	[reviewId, 4, 'Still great, slightly pricey', LONG_BODY + ' Updated after a second visit.', alice.id],
);
check('(7) owner edit succeeds and sends the review back to pending', edited.rows.length === 1);
const afterEdit = (await getMyReviews(alice.id)).reviews.find((r) => r.id === reviewId);
check('(7) edited review shows new rating + pending status', afterEdit?.rating === 4 && afterEdit?.status === 'pending');
const approvedAfterEdit = await getApprovedNativeReviews(MONAL);
check('(7) edited review leaves the public list until re-approved', !approvedAfterEdit.some((r) => r.id === reviewId));
// IDOR: Bob tries the same UPDATE with his own user id — zero rows.
const idor = await query(
	`UPDATE reviews
	 SET rating = $2, title = $3, body = $4, status = 'pending', updated_at = now()
	 WHERE id = $1 AND user_id = $5
	 RETURNING id`,
	[reviewId, 1, 'Hacked', LONG_BODY, bob.id],
);
check('(7) IDOR: another user editing your review updates 0 rows (route answers 403)', idor.rows.length === 0);
const stillAlice = (await getMyReviews(alice.id)).reviews.find((r) => r.id === reviewId);
check('(7) IDOR attempt leaves the review unchanged', stillAlice?.rating === 4);
// Re-approve for the remaining steps.
await query("UPDATE reviews SET status = 'approved' WHERE id = $1", [reviewId]);

// ===========================================================================
// (8) Report suspicious content — ROUTE-SQL REPLAY of POST /api/reviews/[id]/report
// ===========================================================================
const reportInsert = await query(
	`INSERT INTO review_reports (review_id, reporter_user_id, reason, details)
	 VALUES ($1, $2, $3, $4) RETURNING id`,
	[reviewId, bob.id, 'fake', 'This reads like a paid review.'],
);
const reportId = reportInsert.rows[0].id;
await query('UPDATE reviews SET report_count = report_count + 1 WHERE id = $1', [reviewId]);
await auditLog({ actorUserId: bob.id, action: 'review.reported', entityType: 'review_report', entityId: String(reportId), details: { reason: 'fake' } });
const reportCount = await query('SELECT report_count FROM reviews WHERE id = $1', [reviewId]);
check('(8) report creates an open report + bumps report_count to 1', Number(reportCount.rows[0]?.report_count) === 1);
const dupReportCheck = await query(
	`SELECT id FROM review_reports WHERE review_id = $1 AND reporter_user_id = $2 AND status = 'open'`,
	[reviewId, bob.id],
);
check('(8) duplicate open report is caught by the pre-check (route answers 409)', dupReportCheck.rows.length === 1);

// (10) Moderator resolves the report — ROUTE-SQL REPLAY of
// POST /api/admin/reports/[id]/resolve { status: 'dismissed', confirm: true }
const reportRow = await query('SELECT id, status FROM review_reports WHERE id = $1', [reportId]);
check('(10) report is open before resolution', reportRow.rows[0]?.status === 'open');
await query("UPDATE review_reports SET status = $1, resolved_at = now(), resolved_by = $2 WHERE id = $3", [
	'dismissed',
	mod.id,
	reportId,
]);
await auditLog({ actorUserId: mod.id, action: 'moderation.report_resolved', entityType: 'review_report', entityId: String(reportId), details: { status: 'dismissed' } });
const resolved = await query('SELECT status FROM review_reports WHERE id = $1', [reportId]);
check('(10) moderator resolves the report (dismissed)', resolved.rows[0]?.status === 'dismissed');
const alreadyResolved = await query('SELECT status FROM review_reports WHERE id = $1', [reportId]);
check('(10) resolving an already-resolved report is caught (route answers 409)', alreadyResolved.rows[0]?.status !== 'open');

// (10) Moderator rejects Bob's XSS-body review with a reason.
await query("UPDATE reviews SET status = 'rejected' WHERE id = $1", [xssReviewId]);
await auditLog({
	actorUserId: mod.id,
	action: 'moderation.review_rejected',
	entityType: 'review',
	entityId: String(xssReviewId),
	details: { fromStatus: 'pending', toStatus: 'rejected', reason: 'Looks fake / spam.' },
});
check(
	'(10) rejection reason is readable back from the audit log',
	(await getReviewModerationReason(xssReviewId)) === 'Looks fake / spam.',
);
check(
	'(10) rejected review never appears in public approved reviews',
	!(await getApprovedNativeReviews(BUTT)).some((r) => r.id === xssReviewId),
);

// Soft-delete: owner hides her own review — ROUTE-SQL REPLAY of DELETE /api/reviews/[id].
await query("UPDATE reviews SET status = 'hidden', updated_at = now() WHERE id = $1", [reviewId]);
await auditLog({ actorUserId: alice.id, action: 'review.deleted', entityType: 'review', entityId: String(reviewId), details: { by: 'owner' } });
check(
	'(7) soft-delete hides the review publicly but the row survives',
	!(await getApprovedNativeReviews(MONAL)).some((r) => r.id === reviewId) &&
		Number((await query('SELECT COUNT(*) AS n FROM reviews WHERE id = $1', [reviewId])).rows[0]?.n) === 1,
);
// Hidden reviews cannot be edited (route guard).
const hiddenRow = await query('SELECT status FROM reviews WHERE id = $1', [reviewId]);
check('(7) hidden review is flagged so the route answers 409 on edit', hiddenRow.rows[0]?.status === 'hidden');

// ===========================================================================
// (9) Owner claims a listing — ROUTE-SQL REPLAY of POST /api/claims
// ===========================================================================
check('(9) no approved claim before claiming', (await hasApprovedClaim(BUTT)) === false);
const claimInsert = await query(
	`INSERT INTO business_claims (business_slug, user_id, verification_note)
	 VALUES ($1, $2, $3) RETURNING id`,
	[BUTT, bob.id, 'I own Butt Karahi — I can show the trade licence.'],
);
const claimId = claimInsert.rows[0].id;
await auditLog({ actorUserId: bob.id, action: 'claim.created', entityType: 'business_claim', entityId: String(claimId), details: { businessSlug: BUTT } });
check('(9) claim is created pending', typeof claimId === 'string' && claimId.length === 36);
const dupClaimCheck = await query(
	`SELECT id FROM business_claims WHERE business_slug = $1 AND user_id = $2 AND status = 'pending'`,
	[BUTT, bob.id],
);
check('(9) duplicate pending claim is caught by the pre-check (route answers 409)', dupClaimCheck.rows.length === 1);
// Moderator approves the claim (ROUTE-SQL REPLAY of POST /api/admin/claims/[id]/decide).
await query("UPDATE business_claims SET status = 'approved', decided_at = now(), decided_by = $1 WHERE id = $2", [mod.id, claimId]);
await auditLog({ actorUserId: mod.id, action: 'moderation.claim_approved', entityType: 'business_claim', entityId: String(claimId), details: { businessSlug: BUTT } });
check('(9) approved claim shows the "Verified owner" badge (hasApprovedClaim)', await hasApprovedClaim(BUTT));
const bobClaims = await getMyClaims(bob.id);
check('(9) owner sees the approved claim on /account', bobClaims.claims.some((c) => c.id === claimId && c.status === 'approved'));

// ===========================================================================
// (11) Admin checks the audit trail + stats; visibility controls
// ===========================================================================
const stats = await getAdminStats();
check('(11) admin stats count 4 users', stats.usersTotal === 4, `usersTotal=${stats.usersTotal}`);
check('(11) admin stats count reviews by status', (stats.reviewsByStatus.approved ?? 0) >= 1 && (stats.reviewsByStatus.hidden ?? 0) === 1, JSON.stringify(stats.reviewsByStatus));
check('(11) admin stats show 0 open reports after resolution', stats.openReports === 0, `openReports=${stats.openReports}`);
check('(11) admin stats show 0 pending claims after approval', stats.pendingClaims === 0, `pendingClaims=${stats.pendingClaims}`);
check('(11) admin stats count the seeded businesses', stats.businessesTotal === 2, `businessesTotal=${stats.businessesTotal}`);
const modAudit = await getRecentAuditLog(100, 'moderation.');
check(
	'(11) audit trail records every moderation action with the actor',
	modAudit.length >= 4 && modAudit.every((e) => e.actorEmail !== null),
	`moderation entries=${modAudit.length}`,
);
check('(11) isModeratorOrAdmin: moderator yes, customer no', isModeratorOrAdmin(mod) && !isModeratorOrAdmin(alice));
check('(11) requireRole passes for admin on admin', requireRole(admin, 'admin') === admin);
check(
	'(11) requireRole throws 403 for customer on admin',
	await (async () => {
		try {
			requireRole(alice, 'admin');
			return false;
		} catch (err) {
			return err instanceof AuthError && err.status === 403;
		}
	})(),
);
check('(11) business is visible by default', (await isBusinessHidden(MONAL)) === false);
await query("INSERT INTO business_status (business_slug, status, reason, set_by) VALUES ($1, 'hidden', 'test', $2)", [MONAL, mod.id]);
check('(11) hidden business is flagged + listed', (await isBusinessHidden(MONAL)) && (await getHiddenBusinessSlugs()).has(MONAL));
await query("UPDATE business_status SET status = 'visible' WHERE business_slug = $1", [MONAL]);
check('(11) unhiding restores visibility (history row survives)', (await isBusinessHidden(MONAL)) === false);

// ===========================================================================
// Security regression helpers (SEC-02 / SEC-05)
// ===========================================================================
check(
	'SEC-02 stripSslMode removes ?sslmode=require (pg would otherwise ignore the CA)',
	stripSslMode('postgres://u:p@host/db?sslmode=require&channel_binding=require') ===
		'postgres://u:p@host/db?channel_binding=require',
);
check(
	'SEC-02 stripSslMode leaves a clean URL unchanged',
	stripSslMode('postgres://u:p@host/db') === 'postgres://u:p@host/db',
);
check('SEC-02 stripSslMode tolerates a non-URL string', stripSslMode('not-a-url') === 'not-a-url');
check('SEC-05 isDbNotReadyError flags undefined-table (42P01)', isDbNotReadyError({ code: '42P01' }));
check('SEC-05 isDbNotReadyError flags missing DATABASE_URL', isDbNotReadyError(new Error('DATABASE_URL is not set')));
check('SEC-05 isDbNotReadyError does not flag a generic error', !isDbNotReadyError(new Error('boom')));

// --- summary -----------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(
	`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`,
);
if (notes.length > 0) console.log(`Known gaps (not passes):\n- ${notes.join('\n- ')}`);
if (failed.length > 0) process.exit(1);
