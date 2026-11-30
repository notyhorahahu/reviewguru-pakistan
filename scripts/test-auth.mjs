// ReviewGuru Pakistan — auth foundation unit tests (Worker C).
// Run: node scripts/test-auth.mjs   (exit 0 = all pass, 1 = any fail)
// Also wired as: npm test
//
// Tests ONLY the pure functions (password hash/verify, token hash,
// validation, CSRF, rate-limit logic, guards). They need NO live DB
// and NO DATABASE_URL: nothing here touches the network.
// The DB-backed functions (createUser, createSession, getSessionByToken,
// verifyEmailToken, resetPasswordWithToken, auditLog, ...) are NOT
// tested here — they get integration tests in Phase 9, after
// migration 004 is applied to Neon. Do NOT claim they are tested.
//
// Node v22.18+ / v24 strips types from .ts imports natively, so this
// script imports src/lib/*.ts directly. The extensionless relative
// imports inside auth.ts ('./db') are resolved by the test-only hook
// in ./test-ts-hooks.mjs (registered below before any import).

import { register } from 'node:module';

register('./test-ts-hooks.mjs', import.meta.url);

const {
	AuthError,
	CSRF_COOKIE_NAME,
	EMAIL_VERIFICATION_TTL_MS,
	LOCKOUT_MINUTES,
	MAX_FAILED_LOGIN_ATTEMPTS,
	PASSWORD_RESET_TTL_MS,
	SESSION_COOKIE_NAME,
	SESSION_TTL_DAYS,
	SESSION_TTL_MS,
	generateCsrfToken,
	generateToken,
	hashIp,
	hashPassword,
	hashToken,
	requireAuth,
	requireRole,
	validateCsrfToken,
	verifyPassword,
	verifyPasswordHash,
} = await import('../src/lib/auth.ts');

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

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function eq(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

// --- constants ------------------------------------------------------------
check('session cookie name is rgp_session', SESSION_COOKIE_NAME === 'rgp_session');
check('csrf cookie name is rgp_csrf', CSRF_COOKIE_NAME === 'rgp_csrf');
check('session TTL is 7 days', SESSION_TTL_DAYS === 7 && SESSION_TTL_MS === 7 * 24 * 60 * 60 * 1000);
check('email verification TTL is 24h', EMAIL_VERIFICATION_TTL_MS === 24 * 60 * 60 * 1000);
check('password reset TTL is 1h', PASSWORD_RESET_TTL_MS === 60 * 60 * 1000);
check('lockout policy is 5 attempts / 15 min', MAX_FAILED_LOGIN_ATTEMPTS === 5 && LOCKOUT_MINUTES === 15);

// --- password hashing (scrypt) --------------------------------------------
const pw = 'CorrectHorse9';
const h1 = hashPassword(pw);
const h2 = hashPassword(pw);
check('hashPassword returns scrypt$v1$ format', h1.startsWith('scrypt$v1$16384$8$1$'));
check('same password hashes differently (random salt)', h1 !== h2);
check('verifyPasswordHash round-trips both hashes', verifyPasswordHash(pw, h1) && verifyPasswordHash(pw, h2));
check('verifyPasswordHash rejects wrong password', !verifyPasswordHash('WrongPass1', h1));
check('verifyPasswordHash rejects empty password', !verifyPasswordHash('', h1));
check('verifyPasswordHash rejects malformed hash', !verifyPasswordHash(pw, 'not-a-hash'));
check('verifyPasswordHash rejects null hash', !verifyPasswordHash(pw, null));
const tamperedParts = h1.split('$');
tamperedParts[6] = (tamperedParts[6][0] === '0' ? '1' : '0') + tamperedParts[6].slice(1);
check('verifyPasswordHash rejects tampered hash', !verifyPasswordHash(pw, tamperedParts.join('$')));
check('verifyPasswordHash rejects huge-N hash (DoS guard)', !verifyPasswordHash(pw, 'scrypt$v1$1073741824$8$1$' + '00'.repeat(32) + '$' + '00'.repeat(64)));
check('verifyPassword works via user object', verifyPassword({ passwordHash: h1 }, pw));
check('verifyPassword fails for Google-only account (null hash)', !verifyPassword({ passwordHash: null }, pw));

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

// --- guards ----------------------------------------------------------------
const customer = { id: 'u1', email: 'a@b.pk', displayName: 'A', role: 'customer', emailVerifiedAt: null, createdAt: new Date() };
const admin = { ...customer, id: 'u2', role: 'admin' };
check('requireRole passes for allowed role', requireRole(admin, 'admin', 'moderator') === admin);
check('requireRole passes for customer on own role', requireRole(customer, 'customer') === customer);
try {
	requireRole(customer, 'admin');
	check('requireRole throws 403 for wrong role', false);
} catch (err) {
	check('requireRole throws 403 for wrong role', err instanceof AuthError && err.code === 'forbidden' && err.status === 403);
}
try {
	requireRole(null, 'admin');
	check('requireRole throws 401 when signed out', false);
} catch (err) {
	check('requireRole throws 401 when signed out', err instanceof AuthError && err.code === 'unauthenticated' && err.status === 401);
}
try {
	requireAuth(undefined);
	check('requireAuth throws 401 when signed out', false);
} catch (err) {
	check('requireAuth throws 401 when signed out', err instanceof AuthError && err.status === 401);
}
check('requireAuth returns the user when signed in', requireAuth(customer) === customer);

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
