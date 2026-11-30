// ReviewGuru Pakistan — anonymous-journey integration tests.
// (Was: the authenticated customer journey, Phase 9.)
//
// Login/register/admin were REMOVED 30 Nov 2026 (same-to-same with
// ReviewGuru.lk — the original has no accounts). This file now runs
// the REAL DB-backed anonymous flows against the in-memory pg-mem
// stand-in (scripts/test-db-pgmem.mjs), with migrations 001–007
// applied and 2 fixture businesses + 1 approved seed review.
// NOTHING here touches the network or the live Neon DB.
//
// Journey covered:
//   Google reviewer identity (signed cookie) -> review posted pending
//   -> duplicate review rejected -> approved review appears, Verified
//   -> anonymous helpful vote (+1, no double-vote, remove)
//   -> anonymous report (one open report per browser)
//   -> anonymous claim (one pending claim per email, approve -> badge)
//   -> hidden business filtering.
//
// Two honesty notes, read before quoting these numbers:
//  1. The WRITE paths that live in Astro API routes (POST /api/reviews,
//     POST .../helpful, .../report, /api/claims) cannot run under
//     pg-mem: the routes need the Astro runtime and a TCP Postgres.
//     For those steps this file executes the route's EXACT SQL (copied
//     verbatim from the route file, marked "ROUTE-SQL REPLAY" below)
//     plus the same lib calls the route makes, and asserts the same
//     decisions the route makes from the query results (409 duplicate,
//     ...). The full HTTP happy path through the real routes is
//     covered by scripts/test-api-local.mjs against the dev server
//     (write paths answer 503 there with no DB — the honest outcome)
//     and by scripts/test-e2e-db.mjs when a local PostgreSQL is
//     available; until then it is a RECORDED GAP, not a pass.
//     See docs/phase9-test-report.md.
//  2. pg-mem has no plpgsql, so the updated_at triggers are stripped
//     (see test-db-pgmem.mjs). Trigger behaviour on real Postgres is
//     untested here.
//
// Usage: node scripts/test-journey-db.mjs   (exit 0 = all pass, 1 = any fail)
//   pg-mem (default): in-memory stand-in, no server needed.
//   Real Postgres:  RGP_TEST_DATABASE_URL=<redacted>
//                   node scripts/test-journey-db.mjs
//   The real-DB URL MUST point at localhost / 127.0.0.1 / a Unix socket —
//   anything else is refused, so this can never run against live Neon.
//   In real mode migrations 001–007 must already be applied to the
//   scratch DB (see db/migrations/007-anonymous.sql).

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

// Fake Google OAuth config for the reviewer-identity checks only —
// no network, no real client: the HMAC key is this throwaway secret.
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret-for-journey-tests-only';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:4321/api/auth/google/callback';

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
	await query(
		`DELETE FROM reviews WHERE business_slug IN
		 ('monal-restaurant-islamabad', 'butt-karahi-lahore') AND source = 'native'`,
	);
	await query(
		`DELETE FROM business_claims WHERE business_slug IN
		 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`,
	);
	await query(
		`DELETE FROM business_status WHERE business_slug IN
		 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`,
	);
} else {
	register('./test-db-hooks.mjs', import.meta.url);
	({ query } = await import('./test-db-pgmem.mjs'));
}

import { createHash } from 'node:crypto';

const {
	getApprovedNativeReviews,
	getReviewIdMap,
	hasApprovedClaim,
} = await import('../src/lib/reviews.ts');

const { getHiddenBusinessSlugs, isBusinessHidden } = await import('../src/lib/moderation.ts');

const { readVotesCookie } = await import('../src/lib/security.ts');

const { signReviewerIdentity, verifyReviewerIdentity } = await import(
	'../src/lib/oauth-google.ts'
);

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
const MONAL = 'monal-restaurant-islamabad';
const BUTT = 'butt-karahi-lahore';
const LONG_BODY =
	'The food was excellent and the view over the city at sunset made the whole evening worth it.';

// ===========================================================================
// (0) Migration 007 columns exist (anonymous identity)
// ===========================================================================
{
	const cols = await query(
		`SELECT table_name, column_name FROM information_schema.columns
		 WHERE table_name IN ('reviews', 'review_votes', 'review_reports', 'business_claims')
		 AND column_name IN ('reviewer_key', 'reviewer_email_verified', 'voter_key', 'reporter_key', 'claimant_name', 'claimant_email', 'claimant_phone')`,
	);
	const found = new Set(cols.rows.map((r) => `${r.table_name}.${r.column_name}`));
	for (const c of [
		'reviews.reviewer_key',
		'reviews.reviewer_email_verified',
		'review_votes.voter_key',
		'review_reports.reporter_key',
		'business_claims.claimant_name',
		'business_claims.claimant_email',
		'business_claims.claimant_phone',
	]) {
		check(`(0) migration 007 column exists: ${c}`, found.has(c));
	}
	// Behavioural nullability probe (pg-mem does not reflect
	// ALTER ... DROP NOT NULL in information_schema, so assert the
	// behaviour instead: anonymous rows with a NULL user FK insert).
	// These probe rows are deleted again right away.
	const voteProbe = await query(
		`INSERT INTO review_votes (review_id, user_id, voter_key, vote)
		 VALUES (1, NULL, 'probe-voter', 1) RETURNING id`,
	);
	check('(0) review_votes accepts a NULL user_id (anonymous vote)', typeof voteProbe.rows[0].id === 'string');
	await query(`DELETE FROM review_votes WHERE voter_key = 'probe-voter'`);
	const reportProbe = await query(
		`INSERT INTO review_reports (review_id, reporter_user_id, reporter_key, reason)
		 VALUES (1, NULL, 'probe-reporter', 'spam') RETURNING id`,
	);
	check('(0) review_reports accepts a NULL reporter_user_id (anonymous report)', typeof reportProbe.rows[0].id === 'string');
	await query(`DELETE FROM review_reports WHERE reporter_key = 'probe-reporter'`);
}

// ===========================================================================
// (1) Google reviewer identity — signed cookie, no account
// ===========================================================================
const aliceProfile = { sub: 'google-alice-1', email: 'alice.test@example.pk', emailVerified: true, name: 'Alice Test', picture: null };
const aliceCookie = signReviewerIdentity(aliceProfile);
const alice = verifyReviewerIdentity(aliceCookie);
check('(1) reviewer identity round-trips (name + verified email)', alice?.name === 'Alice Test' && alice?.emailVerified === true, `name=${alice?.name}`);
check('(1) a forged reviewer cookie is rejected', verifyReviewerIdentity(`${aliceCookie.slice(0, -4)}XXXX`) === null);
const aliceKey = createHash('sha256').update(alice.sub, 'utf8').digest('hex');

// ===========================================================================
// (2) Review posted pending -> invisible publicly -> approved -> visible
// ===========================================================================
// ROUTE-SQL REPLAY of POST /api/reviews (src/pages/api/reviews/index.ts).
const inserted = await query(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status, reviewer_key, reviewer_email_verified)
	 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, NULL, 'pending', $6, $7)
	 RETURNING id`,
	[MONAL, alice.name, 5, 'Sunset dinner', LONG_BODY, aliceKey, alice.emailVerified],
);
const reviewId = inserted.rows[0].id;
check('(2) native review is inserted pending', Number.isInteger(reviewId), `id=${reviewId}`);
{
	const before = await getApprovedNativeReviews(MONAL);
	check(
		'(2) pending review is NOT shown publicly',
		!before.some((r) => r.id === reviewId),
		`approved=${before.length}`,
	);
}
// Duplicate: same Google identity, same business -> the route's
// pre-check finds it (409) and the unique index is the backstop.
{
	const dup = await query(
		`SELECT id FROM reviews
		 WHERE business_slug = $1 AND reviewer_key = $2 AND status <> 'hidden'`,
		[MONAL, aliceKey],
	);
	check('(2) duplicate review is detected (409 decision)', dup.rows.length === 1);
	let uniqueBlocked = false;
	try {
		await query(
			`INSERT INTO reviews
			 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status, reviewer_key, reviewer_email_verified)
			 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, NULL, 'pending', $6, $7)`,
			[MONAL, alice.name, 4, 'Again', LONG_BODY, aliceKey, true],
		);
	} catch (err) {
		uniqueBlocked = err.code === '23505';
	}
	check('(2) unique index blocks the duplicate insert', uniqueBlocked);
}
// A DIFFERENT Google identity may review the same business.
const bobProfile = { sub: 'google-bob-2', email: 'bob@example.pk', emailVerified: true, name: 'Bob Khan', picture: null };
const bobKey = createHash('sha256').update(bobProfile.sub, 'utf8').digest('hex');
const bobInserted = await query(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status, reviewer_key, reviewer_email_verified)
	 VALUES ($1, $2, $3, $4, $5, 'native', CURRENT_DATE, NULL, 'pending', $6, $7)
	 RETURNING id`,
	[MONAL, bobProfile.name, 4, 'Good karahi nearby', LONG_BODY, bobKey, true],
);
check('(2) a second reviewer may review the same business', Number.isInteger(bobInserted.rows[0].id));
// Approve Alice's review (moderation equivalent: direct SQL, no admin UI).
await query(`UPDATE reviews SET status = 'approved' WHERE id = $1`, [reviewId]);
{
	const after = await getApprovedNativeReviews(MONAL);
	const mine = after.find((r) => r.id === reviewId);
	check('(2) approved review appears publicly', Boolean(mine));
	check(
		'(2) approved Google-posted review shows Verified (email verified at post)',
		mine?.verified === true,
		`verified=${mine?.verified}`,
	);
}
{
	const { ids } = await getReviewIdMap(MONAL);
	const key = `${alice.name}|${new Date().toISOString().slice(0, 10)}`;
	check('(2) review id map wires the review for voting/reporting', ids.get(key) === reviewId, `mapped=${ids.get(key)}`);
}

// ===========================================================================
// (3) Anonymous helpful vote — one per browser, removable
// ===========================================================================
// ROUTE-SQL REPLAY of POST /api/reviews/[id]/helpful: the cookie map
// decides the delta; the count is adjusted on the reviews row.
async function vote(reviewIdArg, voteValue, votesCookie) {
	const votes = readVotesCookie(votesCookie);
	const previous = votes.get(reviewIdArg) ?? 0;
	if (previous === voteValue) {
		const cur = await query('SELECT helpful_count FROM reviews WHERE id = $1', [reviewIdArg]);
		return { helpfulCount: cur.rows[0].helpful_count, votesCookie };
	}
	const updated = await query(
		`UPDATE reviews SET helpful_count = GREATEST(0, helpful_count + $2)
		 WHERE id = $1 RETURNING helpful_count`,
		[reviewIdArg, voteValue - previous],
	);
	if (voteValue === 1) votes.set(reviewIdArg, 1);
	else votes.delete(reviewIdArg);
	const obj = {};
	for (const [id, v] of votes) obj[String(id)] = v;
	return { helpfulCount: updated.rows[0].helpful_count, votesCookie: encodeURIComponent(JSON.stringify(obj)) };
}
{
	// The seed google-maps review on Monal starts at helpful_count 3.
	const seed = await query(
		`SELECT id, helpful_count FROM reviews WHERE business_slug = $1 AND source = 'google-maps'`,
		[MONAL],
	);
	const seedId = seed.rows[0].id;
	let cookie = '';
	const v1 = await vote(seedId, 1, cookie);
	check('(3) anonymous helpful vote raises the count 3 -> 4', v1.helpfulCount === 4, `count=${v1.helpfulCount}`);
	cookie = v1.votesCookie;
	const v2 = await vote(seedId, 1, cookie);
	check('(3) voting again in the same browser changes nothing', v2.helpfulCount === 4, `count=${v2.helpfulCount}`);
	const v3 = await vote(seedId, 0, cookie);
	check('(3) removing the vote drops the count back to 3', v3.helpfulCount === 3, `count=${v3.helpfulCount}`);
}

// ===========================================================================
// (4) Anonymous report — one open report per browser
// ===========================================================================
// ROUTE-SQL REPLAY of POST /api/reviews/[id]/report.
const REPORTER = 'browser-key-1';
{
	const open = await query(
		`SELECT id FROM review_reports
		 WHERE review_id = $1 AND reporter_key = $2 AND status = 'open'`,
		[reviewId, REPORTER],
	);
	check('(4) no open report from this browser yet', open.rows.length === 0);
	const rep = await query(
		`INSERT INTO review_reports (review_id, reporter_user_id, reporter_key, reason, details)
		 VALUES ($1, NULL, $2, $3, $4) RETURNING id`,
		[reviewId, REPORTER, 'spam', 'Looks copied from elsewhere.'],
	);
	check('(4) anonymous report is stored (no account)', typeof rep.rows[0].id === 'string');
	await query('UPDATE reviews SET report_count = report_count + 1 WHERE id = $1', [reviewId]);
	const count = await query('SELECT report_count FROM reviews WHERE id = $1', [reviewId]);
	check('(4) report_count is bumped to 1', count.rows[0].report_count === 1, `report_count=${count.rows[0].report_count}`);
	const dup = await query(
		`SELECT id FROM review_reports
		 WHERE review_id = $1 AND reporter_key = $2 AND status = 'open'`,
		[reviewId, REPORTER],
	);
	check('(4) second report from the same browser is a duplicate (409 decision)', dup.rows.length === 1);
	const other = await query(
		`SELECT id FROM review_reports
		 WHERE review_id = $1 AND reporter_key = $2 AND status = 'open'`,
		[reviewId, 'browser-key-2'],
	);
	check('(4) a different browser may still report', other.rows.length === 0);
}

// ===========================================================================
// (5) Anonymous claim — form with contact details, approve -> badge
// ===========================================================================
// ROUTE-SQL REPLAY of POST /api/claims (src/pages/api/claims.ts).
{
	const pending = await query(
		`SELECT id FROM business_claims
		 WHERE business_slug = $1 AND claimant_email = $2 AND status = 'pending'`,
		[BUTT, 'owner@buttkarahi.pk'],
	);
	check('(5) no pending claim for this business+email yet', pending.rows.length === 0);
	const claim = await query(
		`INSERT INTO business_claims
		 (business_slug, user_id, claimant_name, claimant_email, claimant_phone, verification_note)
		 VALUES ($1, NULL, $2, $3, $4, $5)
		 RETURNING id`,
		[BUTT, 'Bilal Butt', 'owner@buttkarahi.pk', '0300 1112223', 'I own Butt Karahi — I can verify from our business email and registration.'],
	);
	check('(5) anonymous claim is stored with contact details', typeof claim.rows[0].id === 'string', `id=${claim.rows[0].id}`);
	check('(5) no Verified owner badge before approval', (await hasApprovedClaim(BUTT)) === false);
	const dup = await query(
		`SELECT id FROM business_claims
		 WHERE business_slug = $1 AND claimant_email = $2 AND status = 'pending'`,
		[BUTT, 'owner@buttkarahi.pk'],
	);
	check('(5) second claim from the same email is a duplicate (409 decision)', dup.rows.length === 1);
	// Approve the claim (moderation equivalent: direct SQL, no admin UI).
	await query(`UPDATE business_claims SET status = 'approved' WHERE id = $1`, [claim.rows[0].id]);
	check('(5) approved claim shows the Verified owner badge', (await hasApprovedClaim(BUTT)) === true);
}

// ===========================================================================
// (6) Hidden business filtering (moderation record, no admin UI)
// ===========================================================================
check('(6) Monal is not hidden at first', (await isBusinessHidden(MONAL)) === false);
await query(`INSERT INTO business_status (business_slug, status, reason) VALUES ($1, 'hidden', 'test')`, [BUTT]);
check('(6) hidden business is detected', (await isBusinessHidden(BUTT)) === true);
{
	const hidden = await getHiddenBusinessSlugs();
	check('(6) hidden slugs list contains the hidden business', hidden.has(BUTT) && !hidden.has(MONAL));
}
await query(`UPDATE business_status SET status = 'visible' WHERE business_slug = $1`, [BUTT]);
check('(6) unhidden business is visible again', (await isBusinessHidden(BUTT)) === false);

// --- summary ----------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`);
if (failed.length > 0) process.exit(1);
