// ReviewGuru Pakistan — DB-backed authenticated E2E journey (Phase 9).
//
// REAL browser (cached chromium-1255, playwright-core) against a LOCAL dev
// server WITH a scratch PostgreSQL (all six migrations applied, 2 fixture
// businesses, 1 seed review). This is the full HTTP happy path the pg-mem
// journey test cannot run: register -> verify email -> submit review ->
// moderator approves -> review goes public + verified -> helpful vote ->
// report -> moderator resolves -> owner claims -> admin approves claim ->
// "Verified owner" badge -> admin audit trail. NOTHING here touches live
// Neon: the base URL must be a local dev server and the DB URL must be
// localhost / 127.0.0.1 / a Unix socket (anything else is refused).
//
// Setup (done once, see docs/phase9-test-report.md §9):
//   1. Start a scratch PostgreSQL (e.g. pgserver) and create database
//      rgp_test; apply db/migrations/001-006; seed the 2 fixture
//      businesses + 1 seed review (or let test-journey-db.mjs do it).
//   2. Start a dev server against it on another port (the main dev
//      server on :4321 is usually the no-DB one — run this copy from a
//      project copy):  DATABASE_URL=... astro dev --port 4322
//   3. Run: RGP_BASE_URL=http://localhost:4322 \
//           RGP_TEST_DATABASE_URL='postgresql://postgres@127.0.0.1:5433/rgp_test' \
//           node scripts/test-e2e-db.mjs
// Exit 0 = all pass, 1 = any fail. The script resets the scratch DB's
// test rows first (users/reviews/audit rows created by earlier runs).

import { chromium } from 'playwright-core';
import pg from 'pg';
import { join } from 'node:path';
import { homedir } from 'node:os';

const BASE = process.env.RGP_BASE_URL ?? 'http://localhost:4322';
const DB_URL = process.env.RGP_TEST_DATABASE_URL ?? '';
if (!DB_URL) {
	console.error('RGP_TEST_DATABASE_URL is required (local scratch DB only).');
	process.exit(2);
}
const LOCAL_DB =
	DB_URL.includes('localhost') ||
	DB_URL.includes('127.0.0.1') ||
	DB_URL.includes('host=/tmp/') ||
	DB_URL.includes('host=%2Ftmp%2F');
if (!LOCAL_DB || !BASE.includes('localhost') && !BASE.includes('127.0.0.1')) {
	console.error('Refusing to run: base URL and DB URL must both be local.');
	process.exit(2);
}

const CHROME = join(homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
const REVIEW_BODY =
	'The food was excellent and the view over the city at sunset made the whole evening worth it.';

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// --- reset the scratch DB's test rows (repeatable runs) ----------------------
{
	const pool = new pg.Pool({ connectionString: DB_URL });
	try {
		await pool.query('DELETE FROM audit_logs');
		await pool.query(
			`DELETE FROM users WHERE email LIKE '%@e2e-test.pk'`,
		);
		await pool.query(
			`DELETE FROM reviews WHERE business_slug IN
			 ('monal-restaurant-islamabad', 'butt-karahi-lahore') AND source = 'native'`,
		);
		await pool.query(
			`DELETE FROM business_status WHERE business_slug IN
			 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`,
		);
	} finally {
		await pool.end();
	}
}

async function promote(email, role) {
	const pool = new pg.Pool({ connectionString: DB_URL });
	try {
		const res = await pool.query('UPDATE users SET role = $1 WHERE email = $2 RETURNING id', [role, email]);
		return res.rows[0]?.id ?? null;
	} finally {
		await pool.end();
	}
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const pageErrors = [];
async function newPage() {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await ctx.newPage();
	page.on('pageerror', (err) => {
		pageErrors.push(String(err).slice(0, 200));
		console.log('  [pageerror]', String(err).slice(0, 200));
	});
	// Admin approve/reject/hide buttons confirm() first — accept them so
	// the POST actually fires (Playwright auto-dismisses dialogs otherwise).
	page.on('dialog', (dialog) => dialog.accept());
	return { ctx, page };
}

// Poll a predicate in Node until it is true (timeout throws). NOTE: do NOT
// use page.waitForFunction with an async function here — Playwright treats
// the returned Promise object as truthy and resolves on the first poll,
// which made the approval check pass while the review was still pending.
async function waitFor(predicate, timeoutMs = 10000, label = 'condition') {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		if (await predicate()) return true;
		if (Date.now() >= deadline) throw new Error(`Timed out waiting for: ${label}`);
		await new Promise((r) => setTimeout(r, 500));
	}
}

async function registerAndVerify(page, name, email, password) {
	await page.goto(`${BASE}/register`, { waitUntil: 'domcontentloaded' });
	await page.fill('#display-name', name);
	await page.fill('#email', email);
	await page.fill('#password', password);
	await page.locator('#register-form button[type="submit"]').click();
	await page.locator('#success-box:not(.hidden)').waitFor({ timeout: 8000 });
	const link = await page.locator('#verify-link').getAttribute('href');
	check(`register ${name}: success box appears`, Boolean(link), `link=${link}`);
	await page.goto(`${BASE}${link}`, { waitUntil: 'domcontentloaded' });
	const text = (await page.locator('body').textContent()) ?? '';
	check(`verify ${name}: email verified via the one-time link`, /verified/i.test(text) && !/invalid|expired/i.test(text), text.slice(0, 120));
}

async function login(page, email, password) {
	await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
	// Register leaves the user signed in, so /login redirects to /account
	// for an already-authenticated user — that is a valid signed-in state.
	if (new URL(page.url()).pathname === '/account') return;
	await page.fill('#email', email);
	await page.fill('#password', password);
	await page.locator('button[type="submit"]').click();
	await page.waitForURL(/\/account/, { timeout: 8000 });
}

// --- (4)+(5) Alice registers, verifies, is signed in -------------------------
const { ctx: aliceCtx, page: alice } = await newPage();
await registerAndVerify(alice, 'Alice E2E', 'alice@e2e-test.pk', 'Passw0rd1');
const me = await alice.evaluate(async () => {
	const res = await fetch('/api/auth/me');
	return { status: res.status, body: await res.json() };
});
check('(4) /api/auth/me returns Alice after register+verify', me.status === 200 && me.body.user?.email === 'alice@e2e-test.pk', `status=${me.status}`);

// --- (6) Alice submits a review (real star picker + submit handler) ----------
await alice.goto(`${BASE}/write-review/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
check('(6) write-review form renders for a signed-in user', (await alice.locator('#review-form').count()) === 1);
await alice.locator('.star-btn').nth(3).click();
const ratingLabel = (await alice.locator('#rating-label').textContent()) ?? '';
check('(6) clicking the 4th star sets the rating label', /4 stars/i.test(ratingLabel), ratingLabel.trim());
await alice.fill('#review-title', 'Wonderful evening');
await alice.fill('#review-text', REVIEW_BODY);
await alice.check('#policy-agree');
await alice.locator('#review-form button[type="submit"]').click();
await alice.locator('#review-submitted:not(.hidden)').waitFor({ timeout: 8000 });
check('(6) review submits — success box appears', true);
await alice.goto(`${BASE}/account`, { waitUntil: 'domcontentloaded' });
const accountText = (await alice.locator('body').textContent()) ?? '';
check('(6) /account shows the pending review', /Wonderful evening/i.test(accountText) && /pending/i.test(accountText));
await alice.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const bizBefore = (await alice.locator('body').textContent()) ?? '';
check('(6) pending review is NOT on the public biz page yet', !bizBefore.includes(REVIEW_BODY.slice(0, 40)));

// --- (6) duplicate submit is rejected ------------------------------------------
await alice.goto(`${BASE}/write-review/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
await alice.locator('.star-btn').nth(4).click();
await alice.fill('#review-title', 'Wonderful evening');
await alice.fill('#review-text', REVIEW_BODY);
await alice.check('#policy-agree');
await alice.locator('#review-form button[type="submit"]').click();
await alice.locator('#submit-error:not(.hidden)').waitFor({ timeout: 8000 });
const dupErr = (await alice.locator('#submit-error').textContent()) ?? '';
check('(6) duplicate review is rejected (409)', /already reviewed/i.test(dupErr), dupErr.trim().slice(0, 120));

// --- (10) Moderator approves the review in the UI -------------------------------
const { ctx: modCtx, page: mod } = await newPage();
await registerAndVerify(mod, 'Mona Mod', 'mod@e2e-test.pk', 'Passw0rd1');
const modId = await promote('mod@e2e-test.pk', 'moderator');
check('(10) moderator account is promoted via SQL', Boolean(modId));
await login(mod, 'mod@e2e-test.pk', 'Passw0rd1');
await mod.goto(`${BASE}/admin/reviews`, { waitUntil: 'domcontentloaded' });
const modRow = mod.locator('li', { hasText: 'Wonderful evening' }).first();
check('(10) moderator sees the pending review in /admin/reviews', (await modRow.count()) === 1);
await modRow.locator('.moderate[data-action="approve"]').click();
// Wait until the public API serves the approved review (Node-side poll —
// see the waitFor() note above: page.waitForFunction must not be used
// with an async function here).
await waitFor(
	async () => {
		const res = await fetch(`${BASE}/api/reviews?businessSlug=monal-restaurant-islamabad`);
		const out = await res.json();
		return Array.isArray(out.reviews) && out.reviews.some((r) => r.title === 'Wonderful evening');
	},
	10000,
	'approved review in GET /api/reviews',
);
check('(10) moderator approval makes the review public', true);
await alice.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const bizAfter = (await alice.locator('body').textContent()) ?? '';
check('(10) approved review appears on the biz page', bizAfter.includes(REVIEW_BODY.slice(0, 40)));
const aliceCard = alice.locator('article', { hasText: 'Wonderful evening' }).first();
check('(10) approved review shows the Verified badge (author email verified)', /Verified/.test((await aliceCard.textContent()) ?? ''));

// --- Helpful vote + report (Bob, a second customer) ------------------------------
const { ctx: bobCtx, page: bob } = await newPage();
await registerAndVerify(bob, 'Bob E2E', 'bob@e2e-test.pk', 'Passw0rd1');
await bob.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const bobCard = bob.locator('article', { hasText: 'Wonderful evening' }).first();
await bobCard.locator('.helpful-btn').click();
await bob.waitForFunction(
	(card) => card.querySelector('.helpful-count')?.textContent?.trim() === '1',
	await bobCard.elementHandle(),
	{ timeout: 8000 },
).catch(() => {});
const helpfulCount = (await bobCard.locator('.helpful-count').textContent()) ?? '';
check('helpful vote: Bob votes +1, count becomes 1', helpfulCount.trim() === '1', `count=${helpfulCount.trim()}`);
await bobCard.locator('.report-toggle').click();
await bobCard.locator('.report-form select[name="reason"]').selectOption('spam');
await bobCard.locator('.report-form button[type="submit"]').click();
await bobCard.locator('.report-ok:not(.hidden)').waitFor({ timeout: 8000 });
check('(8) Bob reports the review (spam) — confirmation appears', true);

// --- (10) Moderator resolves the report in the UI --------------------------------
await mod.goto(`${BASE}/admin/reports`, { waitUntil: 'domcontentloaded' });
const reportRow = mod.locator('li', { hasText: 'Wonderful evening' }).first();
check('(10) moderator sees the open report in /admin/reports', (await reportRow.count()) === 1);
await reportRow.locator('.resolve[data-status="dismissed"]').click();
// The resolve handler reloads the page on success — wait for that load
// before evaluating in the page, or the execution context is destroyed.
await mod.waitForEvent('load', { timeout: 10000 }).catch(() => null);
const statsAfterReport = await mod.evaluate(async (base) => {
	const res = await fetch(`${base}/api/admin/stats`);
	return { status: res.status, body: await res.json() };
}, BASE);
check('(10) resolving the report leaves 0 open reports', statsAfterReport.status === 200 && statsAfterReport.body.stats?.openReports === 0, `openReports=${statsAfterReport.body.stats?.openReports}`);

// --- (9) Alice claims Butt Karahi --------------------------------------------------
await alice.goto(`${BASE}/claim/butt-karahi-lahore`, { waitUntil: 'domcontentloaded' });
await alice.fill('#verification-note', 'I own Butt Karahi — I can show the trade licence.');
await alice.locator('#claim-form button[type="submit"]').click();
await alice.locator('#done-box:not(.hidden)').waitFor({ timeout: 8000 });
check('(9) claim submits — done box appears', true);

// --- (10) Admin approves the claim in the UI -----------------------------------------
const { ctx: adminCtx, page: admin } = await newPage();
await registerAndVerify(admin, 'Admin E2E', 'admin@e2e-test.pk', 'Passw0rd1');
const adminId = await promote('admin@e2e-test.pk', 'admin');
check('(11) admin account is promoted via SQL', Boolean(adminId));
await login(admin, 'admin@e2e-test.pk', 'Passw0rd1');
await admin.goto(`${BASE}/admin/claims`, { waitUntil: 'domcontentloaded' });
const claimRow = admin.locator('li', { hasText: 'Butt Karahi' }).first();
check('(9) admin sees the pending claim in /admin/claims', (await claimRow.count()) === 1);
await claimRow.locator('.decide[data-decision="approve"]').click();
// The decide handler reloads the page on success — wait for that load
// before evaluating in the page, or the execution context is destroyed.
await admin.waitForEvent('load', { timeout: 10000 }).catch(() => null);
await waitFor(
	async () => {
		const res = await fetch(`${BASE}/biz/butt-karahi-lahore`);
		const html = await res.text();
		return /Verified owner/i.test(html);
	},
	10000,
	'"Verified owner" badge on /biz/butt-karahi-lahore',
);
check('(9) approved claim shows the "Verified owner" badge on the biz page', true);

// --- (11) Admin checks stats + audit trail ---------------------------------------------
const stats = await admin.evaluate(async (base) => {
	const res = await fetch(`${base}/api/admin/stats`);
	return { status: res.status, body: await res.json() };
}, BASE);
check('(11) admin stats count 4 users', stats.status === 200 && stats.body.stats?.usersTotal === 4, `usersTotal=${stats.body.stats?.usersTotal}`);
check('(11) admin stats show 0 open reports, 0 pending claims', stats.body.stats?.openReports === 0 && stats.body.stats?.pendingClaims === 0, `openReports=${stats.body.stats?.openReports} pendingClaims=${stats.body.stats?.pendingClaims}`);
check(
	'(11) admin stats count approved reviews (seed + Alice)',
	(stats.body.stats?.reviewsByStatus?.approved ?? 0) >= 2,
	JSON.stringify(stats.body.stats?.reviewsByStatus),
);
await admin.goto(`${BASE}/admin/audit-log`, { waitUntil: 'domcontentloaded' });
const auditText = (await admin.locator('body').textContent()) ?? '';
check('(11) audit log shows the moderation approval', /moderation\.review_approved/i.test(auditText));

// --- no JS errors anywhere --------------------------------------------------------------
check('no uncaught JS errors on any visited page', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();

// --- summary -------------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(
	`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`,
);
if (failed.length > 0) process.exit(1);
