// ReviewGuru Pakistan — no-accounts unit tests (was: auth foundation).
// Run: node scripts/test-auth.mjs   (exit 0 = all pass, 1 = any fail)
// Also wired as: npm test
//
// Login/register/admin were REMOVED 30 Nov 2026 (same-to-same with
// ReviewGuru.lk — the original has no accounts). This file now tests
// what replaced them, using ONLY pure functions — NO live DB and NO
// DATABASE_URL, nothing here touches the network:
//   * security.ts: tokens, IP hashing, CSRF, anonymous-vote cookies
//   * oauth-google.ts: signed reviewer identity (Google at post time)
//     + safe `next` URLs (write-review only, never an open redirect)
//   * validation.ts + rate-limit.ts (unchanged public behaviour)
//   * REGRESSION: every removed login/register/admin page, API route
//     and lib file must NOT exist on disk.
// The DB-backed anonymous flows (review post, vote, report, claim)
// get integration tests in scripts/test-journey-db.mjs against pg-mem.
//
// Node v22.18+ / v24 strips types from .ts imports natively, so this
// script imports src/lib/*.ts directly. The extensionless relative
// imports inside the libs ('./security') are resolved by the test-only
// hook in ./test-ts-hooks.mjs (registered below before any import).

import { register } from 'node:module';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

register('./test-ts-hooks.mjs', import.meta.url);

// Fake Google OAuth config for the reviewer-identity tests only —
// no network, no real client: the HMAC key is this throwaway secret.
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret-for-unit-tests-only';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:4321/api/auth/google/callback';

const {
	CSRF_COOKIE_NAME,
	VOTER_COOKIE_NAME,
	VOTES_COOKIE_NAME,
	generateCsrfToken,
	generateToken,
	hashIp,
	hashToken,
	readVotesCookie,
	validateCsrfToken,
} = await import('../src/lib/security.ts');

const {
	REVIEWER_COOKIE_NAME,
	isGoogleOAuthConfigured,
	safeOAuthNext,
	signReviewerIdentity,
	verifyReviewerIdentity,
} = await import('../src/lib/oauth-google.ts');

const {
	validateDisplayName,
	validateEmail,
	validatePagination,
	validatePassword,
	validateReviewBody,
	validateReviewTitle,
	validateSlug,
} = await import('../src/lib/validation.ts');

const { InMemoryRateLimiter } = await import('../src/lib/rate-limit.ts');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function eq(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

// --- removed login/register/admin files must not exist ----------------------
const REMOVED_FILES = [
	'src/pages/account.astro',
	'src/pages/login.astro',
	'src/pages/logout.astro',
	'src/pages/register.astro',
	'src/pages/forgot-password.astro',
	'src/pages/reset-password.astro',
	'src/pages/verify-email.astro',
	'src/pages/admin/index.astro',
	'src/pages/admin/login.astro',
	'src/pages/admin/users.astro',
	'src/pages/admin/businesses.astro',
	'src/pages/admin/reviews.astro',
	'src/pages/admin/reports.astro',
	'src/pages/admin/claims.astro',
	'src/pages/admin/appeals.astro',
	'src/pages/admin/audit-log.astro',
	'src/pages/admin/settings.astro',
	'src/components/AdminNav.astro',
	'src/pages/api/admin/stats.ts',
	'src/pages/api/admin/appeals/[id]/decide.ts',
	'src/pages/api/admin/businesses/[slug]/visibility.ts',
	'src/pages/api/admin/claims/[id]/decide.ts',
	'src/pages/api/admin/reports/[id]/resolve.ts',
	'src/pages/api/admin/reviews/[id]/moderate.ts',
	'src/pages/api/admin/users/[id]/active.ts',
	'src/pages/api/admin/users/[id]/role.ts',
	'src/pages/api/auth/change-password.ts',
	'src/pages/api/auth/delete-account-request.ts',
	'src/pages/api/auth/forgot-password.ts',
	'src/pages/api/auth/login.ts',
	'src/pages/api/auth/logout.ts',
	'src/pages/api/auth/me.ts',
	'src/pages/api/auth/register.ts',
	'src/pages/api/auth/reset-password.ts',
	'src/pages/api/auth/verify-email.ts',
	'src/pages/api/reviews/[id]/appeal.ts',
	'src/pages/api/reviews/[id].ts',
	'src/lib/auth.ts',
	'src/lib/admin-guard.ts',
];
let removedGone = 0;
for (const f of REMOVED_FILES) {
	if (!existsSync(join(ROOT, f))) removedGone += 1;
	else check(`removed file is gone: ${f}`, false);
}
check(
	`all ${REMOVED_FILES.length} removed login/admin files are gone`,
	removedGone === REMOVED_FILES.length,
	`${removedGone}/${REMOVED_FILES.length} gone`,
);
// ...and the Google-only auth pair + the kept review/claim APIs stay.
for (const f of [
	'src/pages/api/auth/google.ts',
	'src/pages/api/auth/google/callback.ts',
	'src/pages/api/reviews/index.ts',
	'src/pages/api/reviews/[id]/helpful.ts',
	'src/pages/api/reviews/[id]/report.ts',
	'src/pages/api/claims.ts',
	'src/pages/api/health.ts',
	'src/pages/write-review/[slug].astro',
	'src/pages/claim/[slug].astro',
]) {
	check(`kept file still exists: ${f}`, existsSync(join(ROOT, f)));
}

// --- constants ------------------------------------------------------------
check('csrf cookie name is rgp_csrf', CSRF_COOKIE_NAME === 'rgp_csrf');
check('reviewer cookie name is rgp_reviewer', REVIEWER_COOKIE_NAME === 'rgp_reviewer');
check('voter cookie names are rgp_voter / rgp_votes', VOTER_COOKIE_NAME === 'rgp_voter' && VOTES_COOKIE_NAME === 'rgp_votes');

// --- tokens + IP hashing ---------------------------------------------------
const t1 = generateToken();
const t2 = generateToken();
check('generateToken is 43-char base64url (32 bytes)', /^[A-Za-z0-9_-]{43}$/.test(t1));
check('generateToken is unique', t1 !== t2);
check('hashToken is deterministic 64-hex sha256', /^[0-9a-f]{64}$/.test(hashToken(t1)) && hashToken(t1) === hashToken(t1));
check('hashToken differs per token', hashToken(t1) !== hashToken(t2));
check('hashToken of empty string is known sha256', hashToken('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
check('hashIp is deterministic sha256, never the raw IP', /^[0-9a-f]{64}$/.test(hashIp('203.0.113.7')) && hashIp('203.0.113.7') !== '203.0.113.7' && hashIp('203.0.113.7') === hashIp('203.0.113.7'));
check('hashIp returns null for missing IP', hashIp(null) === null && hashIp('') === null && hashIp(undefined) === null);

// --- CSRF ------------------------------------------------------------------
const csrf = generateCsrfToken();
check('generateCsrfToken is 43-char base64url', /^[A-Za-z0-9_-]{43}$/.test(csrf));
check('validateCsrfToken accepts matching tokens', validateCsrfToken(csrf, csrf));
check('validateCsrfToken rejects mismatch', !validateCsrfToken(csrf, generateCsrfToken()));
check('validateCsrfToken rejects missing values', !validateCsrfToken(null, csrf) && !validateCsrfToken(csrf, null) && !validateCsrfToken('', ''));
check('validateCsrfToken rejects different lengths (no throw)', !validateCsrfToken('short', csrf));

// --- reviewer identity (Google at post time, signed cookie) -----------------
check('Google OAuth reads as configured in this test env', isGoogleOAuthConfigured());
const profile = { sub: 'google-sub-123', email: 'Ayesha.Test@Example.pk', emailVerified: true, name: 'Ayesha Test', picture: null };
const signed = signReviewerIdentity(profile);
check('signReviewerIdentity returns payload.signature', signed.split('.').length === 2);
const ident = verifyReviewerIdentity(signed);
check('verifyReviewerIdentity round-trips the profile', ident?.sub === 'google-sub-123' && ident?.name === 'Ayesha Test' && ident?.emailVerified === true);
check('verifyReviewerIdentity lowercases the email', ident?.email === 'ayesha.test@example.pk');
check('verifyReviewerIdentity rejects a forged payload', (() => {
	const [payload] = signed.split('.');
	return verifyReviewerIdentity(`${payload}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`) === null;
})());
check('verifyReviewerIdentity rejects a tampered name', (() => {
	const fake = Buffer.from(JSON.stringify({ sub: 'google-sub-123', name: 'Mallory', email: 'a@b.pk', emailVerified: true, exp: Date.now() + 60000 }), 'utf8').toString('base64url');
	return verifyReviewerIdentity(`${fake}.${signed.split('.')[1]}`) === null;
})());
check('verifyReviewerIdentity rejects an expired identity', (() => {
	const expired = Buffer.from(JSON.stringify({ sub: 'x', name: 'Old', email: 'a@b.pk', emailVerified: true, exp: Date.now() - 1000 }), 'utf8').toString('base64url');
	return verifyReviewerIdentity(`${expired}.${signed.split('.')[1]}`) === null;
})());
check('verifyReviewerIdentity rejects garbage / missing', verifyReviewerIdentity(null) === null && verifyReviewerIdentity('') === null && verifyReviewerIdentity('not-a-cookie') === null);
check('signReviewerIdentity falls back to the email local-part for a name', (() => {
	const noName = signReviewerIdentity({ sub: 's2', email: 'ali.raza@example.pk', emailVerified: false, name: null, picture: null });
	return verifyReviewerIdentity(noName)?.name === 'ali raza';
})());

// --- safeOAuthNext: write-review only, never an open redirect ---------------
check('safeOAuthNext allows a write-review URL', safeOAuthNext('/write-review/monal-restaurant-islamabad') === '/write-review/monal-restaurant-islamabad');
check('safeOAuthNext rejects /login', safeOAuthNext('/login') === '/browse');
check('safeOAuthNext rejects /admin', safeOAuthNext('/admin') === '/browse');
check('safeOAuthNext rejects /account', safeOAuthNext('/account') === '/browse');
check('safeOAuthNext rejects absolute URLs', safeOAuthNext('https://evil.example/x') === '/browse');
check('safeOAuthNext rejects protocol-relative URLs', safeOAuthNext('//evil.example/x') === '/browse');
check('safeOAuthNext rejects missing / bad input', safeOAuthNext(null) === '/browse' && safeOAuthNext('') === '/browse' && safeOAuthNext('/write-review/') === '/browse');

// --- anonymous vote cookie parsing ------------------------------------------
check('readVotesCookie parses a votes map', (() => {
	const v = readVotesCookie(encodeURIComponent(JSON.stringify({ 42: 1, 7: 1 })));
	return v.get(42) === 1 && v.get(7) === 1 && v.size === 2;
})());
check('readVotesCookie ignores non-1 votes', readVotesCookie(encodeURIComponent(JSON.stringify({ 42: 0 }))).size === 0);
check('readVotesCookie returns empty for garbage / missing', readVotesCookie('%%%').size === 0 && readVotesCookie(null).size === 0 && readVotesCookie('').size === 0);

// --- validation: email ------------------------------------------------------
check('validateEmail accepts normal address', validateEmail('arslan@example.com').ok);
check('validateEmail accepts plus addressing', validateEmail('a+b@mail.example.pk').ok);
check('validateEmail rejects missing @', !validateEmail('notanemail').ok);
check('validateEmail rejects missing domain', !validateEmail('a@').ok);
check('validateEmail rejects spaces', !validateEmail('a b@c.com').ok);
check('validateEmail rejects empty / non-string', !validateEmail('').ok && !validateEmail(null).ok && !validateEmail(42).ok);

// --- validation: password ---------------------------------------------------
check('validatePassword accepts good password', validatePassword('Passw0rd').ok);
check('validatePassword rejects short password', !validatePassword('Ab1').ok);
check('validatePassword rejects letters-only', !validatePassword('PasswordOnly').ok);
check('validatePassword rejects digits-only', !validatePassword('12345678').ok);
check('validatePassword rejects empty', !validatePassword('').ok);
check('validatePassword reports all failures at once', eq(validatePassword('x').errors.length, 2)); // too short + no number ('x' IS a letter)

// --- validation: display name / review / slug -------------------------------
check('validateDisplayName accepts normal name', validateDisplayName('Ayesha K.').ok);
check('validateDisplayName rejects 1-char name', !validateDisplayName('A').ok);
check('validateDisplayName rejects 81-char name', !validateDisplayName('x'.repeat(81)).ok);
check('validateReviewTitle allows empty (untitled review)', validateReviewTitle('').ok && validateReviewTitle(null).ok);
check('validateReviewTitle rejects >120 chars', !validateReviewTitle('x'.repeat(121)).ok);
check('validateReviewBody rejects <40 chars', !validateReviewBody('Too short.').ok);
check('validateReviewBody accepts 40 chars', validateReviewBody('x'.repeat(40)).ok);
check('validateReviewBody rejects >5000 chars', !validateReviewBody('x'.repeat(5001)).ok);
check('validateSlug accepts business slug', validateSlug('monal-restaurant-islamabad').ok);
check('validateSlug rejects uppercase', !validateSlug('Monal').ok);
check('validateSlug rejects spaces / trailing hyphen', !validateSlug('a b').ok && !validateSlug('abc-').ok);

// --- validation: pagination -------------------------------------------------
const pg1 = validatePagination('2', '10');
check('validatePagination parses string params', pg1.ok && pg1.page === 2 && pg1.pageSize === 10);
const pg2 = validatePagination(undefined, undefined);
check('validatePagination defaults to page 1 / size 20', pg2.ok && pg2.page === 1 && pg2.pageSize === 20);
const pg3 = validatePagination('0', '999');
check('validatePagination clamps bad values with errors', !pg3.ok && pg3.page === 1 && pg3.pageSize === 50 && pg3.errors.length === 2);
const pg4 = validatePagination('abc', '10');
check('validatePagination rejects non-numeric page', !pg4.ok && pg4.page === 1);

// --- rate limiter -----------------------------------------------------------
let now = 1_000_000;
const clock = () => now;
const limiter = new InMemoryRateLimiter({ windowMs: 60_000, max: 3, now: clock });
check('rate limiter allows up to max', limiter.check('k1').allowed && limiter.check('k1').allowed && limiter.check('k1').allowed);
const blocked = limiter.check('k1');
check('rate limiter blocks past max', !blocked.allowed && blocked.remaining === 0);
check('rate limiter isolates keys', limiter.check('k2').allowed);
check('rate limiter reports remaining counts', limiter.check('k2').remaining === 1);
now += 60_000;
check('rate limiter resets after window', limiter.check('k1').allowed);
const cleanupLimiter = new InMemoryRateLimiter({ windowMs: 1000, max: 5, now: clock });
cleanupLimiter.check('a');
cleanupLimiter.check('b');
now += 2000;
check('rate limiter cleanup removes expired windows', cleanupLimiter.cleanup() === 2 && cleanupLimiter.size === 0);
try {
	new InMemoryRateLimiter({ windowMs: 0, max: 5 });
	check('rate limiter rejects bad config', false);
} catch {
	check('rate limiter rejects bad config', true);
}

// --- summary ----------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`);
if (failed.length > 0) process.exit(1);
