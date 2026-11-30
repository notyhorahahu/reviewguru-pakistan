// ReviewGuru Pakistan — DB-backed ANONYMOUS E2E journey.
// (Was: the authenticated E2E journey, Phase 9.)
//
// REAL browser (cached chromium-1255, playwright-core) against a LOCAL dev
// server WITH a scratch PostgreSQL (all seven migrations applied, 2 fixture
// businesses, 1 seed review). Login/register/admin were REMOVED 30 Nov 2026
// (same-to-same with ReviewGuru.lk), so this is now the anonymous happy
// path the pg-mem journey test cannot run:
//   removed pages 404 -> anonymous helpful vote (toggle) -> anonymous
//   report (one open report per browser) -> claim form (validation,
//   submit, duplicate) -> write-review form (stars, draft, Google
//   round-trip honest error without an OAuth client) -> a Google-posted
//   review (seeded via SQL, as the real Google round-trip needs an
//   OAuth client) approved via SQL -> public + Verified badge.
// NOTHING here touches live Neon: the base URL must be a local dev server
// and the DB URL must be localhost / 127.0.0.1 / a Unix socket (anything
// else is refused).
//
// Setup (done once, see docs/phase9-test-report.md §9):
//   1. Start a scratch PostgreSQL (e.g. pgserver) and create database
//      rgp_test; apply db/migrations/001-007; seed the 2 fixture
//      businesses + 1 seed review (or let test-journey-db.mjs do it).
//   2. Start a dev server against it on another port (the main dev
//      server on :4321 is usually the no-DB one — run this copy from a
//      project copy):  DATABASE_URL=<redacted>
//   3. Run: RGP_BASE_URL=http://localhost:4322 \
//           RGP_TEST_DATABASE_URL=<redacted>
//           node scripts/test-e2e-db.mjs
// Exit 0 = all pass, 1 = any fail. The script resets the scratch DB's
// test rows first (native reviews / reports / claims / hidden rows
// created by earlier runs).

import { chromium } from 'playwright-core';
import pg from 'pg';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';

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

async function db(sql, params = []) {
	const pool = new pg.Pool({ connectionString: DB_URL });
	try {
		return await pool.query(sql, params);
	} finally {
		await pool.end();
	}
}

// --- reset the scratch DB's test rows (repeatable runs) ----------------------
await db(`DELETE FROM reviews WHERE business_slug IN
	 ('monal-restaurant-islamabad', 'butt-karahi-lahore') AND source = 'native'`);
await db(`DELETE FROM review_reports WHERE review_id IN
	 (SELECT id FROM reviews WHERE business_slug IN ('monal-restaurant-islamabad', 'butt-karahi-lahore'))`);
await db(`DELETE FROM business_claims WHERE business_slug IN
	 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`);
await db(`DELETE FROM business_status WHERE business_slug IN
	 ('monal-restaurant-islamabad', 'butt-karahi-lahore')`);
await db(`UPDATE reviews SET helpful_count = 3, report_count = 0
	 WHERE business_slug = 'monal-restaurant-islamabad' AND source = 'google-maps'`);

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const pageErrors = [];
async function newPage() {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await ctx.newPage();
	page.on('pageerror', (err) => {
		pageErrors.push(String(err).slice(0, 200));
		console.log('  [pageerror]', String(err).slice(0, 200));
	});
	return { ctx, page };
}

// Poll a predicate in Node until it is true (timeout throws). NOTE: do NOT
// use page.waitForFunction with an async function here — Playwright treats
// the returned Promise object as truthy and resolves on the first poll.
async function waitFor(predicate, timeoutMs = 10000, label = 'condition') {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		if (await predicate()) return true;
		if (Date.now() >= deadline) throw new Error(`Timed out waiting for: ${label}`);
		await new Promise((r) => setTimeout(r, 500));
	}
}

const { ctx, page } = await newPage();

// --- removed pages 404 -------------------------------------------------------
for (const path of ['/login', '/register', '/account', '/admin', '/admin/login']) {
	await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
	const h1 = (await page.locator('h1').first().textContent()) ?? '';
	check(`removed page ${path} is a 404`, /not found/i.test(h1), h1.trim().slice(0, 80));
}
check('no sign-in link in the header', (await page.locator('header a[href="/login"]').count()) === 0);

// --- anonymous helpful vote toggles on the biz page --------------------------
await page.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const seedCard = page.locator('article', { hasText: 'Seed Reviewer' }).first();
check('seed review is on the biz page', (await seedCard.count()) === 1);
const helpfulBtn = seedCard.locator('.helpful-btn');
await helpfulBtn.click();
await waitFor(
	async () => ((await seedCard.locator('.helpful-count').textContent()) ?? '').trim() === '4',
	8000,
	'helpful count 3 -> 4',
);
check('anonymous helpful vote: count becomes 4', true);
await helpfulBtn.click();
await waitFor(
	async () => ((await seedCard.locator('.helpful-count').textContent()) ?? '').trim() === '3',
	8000,
	'helpful count 4 -> 3',
);
check('anonymous helpful vote: clicking again removes the vote (count 3)', true);

// --- anonymous report (one open report per browser) --------------------------
await seedCard.locator('.report-toggle').click();
await seedCard.locator('.report-form select[name="reason"]').selectOption('spam');
await seedCard.locator('.report-form button[type="submit"]').click();
await seedCard.locator('.report-ok:not(.hidden)').waitFor({ timeout: 8000 });
check('anonymous report submits — confirmation appears', true);
await seedCard.locator('.report-form button[type="submit"]').click();
await seedCard.locator('.report-error:not(.hidden)').waitFor({ timeout: 8000 });
const reportErr = (await seedCard.locator('.report-error').textContent()) ?? '';
check('second report from the same browser is rejected (409)', /already reported/i.test(reportErr), reportErr.trim().slice(0, 120));

// --- anonymous claim form ----------------------------------------------------
await page.goto(`${BASE}/claim/butt-karahi-lahore`, { waitUntil: 'domcontentloaded' });
await page.fill('#claimant-name', 'Bilal Butt');
await page.fill('#claimant-email', 'notanemail');
await page.fill('#verification-note', 'I own Butt Karahi — I can show the trade licence.');
await page.locator('#claim-form button[type="submit"]').click();
await page.locator('#form-error:not(.hidden)').waitFor({ timeout: 5000 });
const claimErr = (await page.locator('#form-error').textContent()) ?? '';
check('claim with a bad email shows an error (400 path)', /valid.*email/i.test(claimErr), claimErr.trim().slice(0, 120));
await page.fill('#claimant-email', 'owner@buttkarahi.pk');
await page.locator('#claim-form button[type="submit"]').click();
await page.locator('#done-box:not(.hidden)').waitFor({ timeout: 8000 });
check('claim submits — done box appears', true);
{
	const row = await db(
		`SELECT claimant_name, status FROM business_claims
		 WHERE business_slug = 'butt-karahi-lahore' AND claimant_email = 'owner@buttkarahi.pk'`,
	);
	check('claim row is stored with contact details (no account)', row.rows[0]?.claimant_name === 'Bilal Butt' && row.rows[0]?.status === 'pending');
}
// Duplicate claim from the same email.
await page.goto(`${BASE}/claim/butt-karahi-lahore`, { waitUntil: 'domcontentloaded' });
await page.fill('#claimant-name', 'Bilal Butt');
await page.fill('#claimant-email', 'owner@buttkarahi.pk');
await page.fill('#verification-note', 'I own Butt Karahi — I can show the trade licence.');
await page.locator('#claim-form button[type="submit"]').click();
await page.locator('#form-error:not(.hidden)').waitFor({ timeout: 8000 });
const dupClaimErr = (await page.locator('#form-error').textContent()) ?? '';
check('duplicate claim from the same email is rejected (409)', /already pending/i.test(dupClaimErr), dupClaimErr.trim().slice(0, 120));
// Approve the claim via SQL (moderation equivalent, no admin UI) -> badge.
await db(`UPDATE business_claims SET status = 'approved' WHERE business_slug = 'butt-karahi-lahore' AND claimant_email = 'owner@buttkarahi.pk'`);
await waitFor(
	async () => {
		const res = await fetch(`${BASE}/biz/butt-karahi-lahore`);
		const html = await res.text();
		return /Verified owner/i.test(html);
	},
	10000,
	'"Verified owner" badge on /biz/butt-karahi-lahore',
);
check('approved claim shows the "Verified owner" badge on the biz page', true);

// --- write-review: form, draft, Google round-trip (honest error) -------------
await page.goto(`${BASE}/write-review/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
check('write-review form renders for every visitor (no sign-in wall)', (await page.locator('#review-form').count()) === 1);
await page.locator('.star-btn').nth(4).click();
const ratingLabel = (await page.locator('#rating-label').textContent()) ?? '';
check('clicking the 5th star sets the rating label', /5 stars/i.test(ratingLabel), ratingLabel.trim());
await page.fill('#review-title', 'Wonderful evening');
await page.fill('#review-text', REVIEW_BODY);
await page.check('#policy-agree');
await page.locator('#review-form button[type="submit"]').click();
// No OAuth client is configured in the test env: Google start sends the
// visitor back with an honest error, and the draft must survive.
await page.waitForURL(/\/write-review\/monal-restaurant-islamabad\?error=google-unavailable/, { timeout: 8000 });
check('submit without an OAuth client returns with an honest error', page.url().includes('error=google-unavailable'), page.url());
const draftText = await page.locator('#review-text').inputValue();
check('the draft survives the Google round-trip', draftText === REVIEW_BODY);
const googleErr = (await page.locator('body').textContent()) ?? '';
check('the page explains Google sign-in is not set up yet', /not set up yet/i.test(googleErr));

// --- a Google-posted review, approved via SQL, goes public + Verified --------
const reviewerKey = createHash('sha256').update('google-e2e-alice', 'utf8').digest('hex');
const ins = await db(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, user_id, status, reviewer_key, reviewer_email_verified)
	 VALUES ('monal-restaurant-islamabad', 'Alice E2E', 5, 'Wonderful evening', $1, 'native', CURRENT_DATE, NULL, 'pending', $2, true)
	 RETURNING id`,
	[REVIEW_BODY, reviewerKey],
);
const e2eReviewId = ins.rows[0].id;
await page.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const bizBefore = (await page.locator('body').textContent()) ?? '';
check('pending review is NOT on the public biz page yet', !bizBefore.includes(REVIEW_BODY.slice(0, 40)));
await db(`UPDATE reviews SET status = 'approved' WHERE id = $1`, [e2eReviewId]);
await waitFor(
	async () => {
		const res = await fetch(`${BASE}/api/reviews?businessSlug=monal-restaurant-islamabad`);
		const out = await res.json();
		return Array.isArray(out.reviews) && out.reviews.some((r) => r.title === 'Wonderful evening');
	},
	10000,
	'approved review in GET /api/reviews',
);
check('approved review is served by the public API', true);
await page.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
const bizAfter = (await page.locator('body').textContent()) ?? '';
check('approved review appears on the biz page', bizAfter.includes(REVIEW_BODY.slice(0, 40)));
const aliceCard = page.locator('article', { hasText: 'Wonderful evening' }).first();
check('approved Google-posted review shows the Verified badge', /Verified/.test((await aliceCard.textContent()) ?? ''));

// --- no JS errors anywhere ---------------------------------------------------
check('no uncaught JS errors on any visited page', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();

// --- summary -------------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(
	`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`,
);
if (failed.length > 0) process.exit(1);
