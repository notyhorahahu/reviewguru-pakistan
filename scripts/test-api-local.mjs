// ReviewGuru Pakistan — API + public-page journey tests (Phase 9).
//
// Runs against a LOCAL dev server (`astro dev`, DATABASE_URL UNSET —
// the app falls back to seed.json). No live DB is touched: with no
// DATABASE_URL every DB-backed write path must answer 503 "being set
// up" (or 401/403 before it ever reaches the DB), never 500 and
// never a silent success. The write-path happy paths are covered by
// scripts/test-journey-db.mjs against a scratch local PostgreSQL;
// this file covers the public read journey + the no-accounts guard
// behaviour that is reachable without a DB:
//   * removed login/register/admin pages + APIs answer 404,
//   * the header carries no sign-in link,
//   * write-review shows the Google-at-post-time flow,
//   * anonymous vote/report/claim validation + CSRF still hold.
//
// Usage: start the dev server first (it is normally already running
// on :4321), then:  node scripts/test-api-local.mjs
// Override the base URL:  RGP_BASE_URL=http://localhost:4321 node scripts/test-api-local.mjs
// Exit 0 = all pass, 1 = any fail.

const BASE = process.env.RGP_BASE_URL ?? 'http://localhost:4321';

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function get(path, opts = {}) {
	const res = await fetch(`${BASE}${path}`, opts);
	const text = await res.text();
	return { res, text, status: res.status };
}

async function postJson(path, body, extraHeaders = {}) {
	const res = await fetch(`${BASE}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...extraHeaders },
		body: JSON.stringify(body),
	});
	const text = await res.text();
	let jsonBody = null;
	try {
		jsonBody = JSON.parse(text);
	} catch {
		/* non-JSON body */
	}
	return { res, text, json: jsonBody, status: res.status };
}

// --- (1) homepage loads ---------------------------------------------------
{
	const { res, text, status } = await get('/');
	check('(1) homepage loads (200)', status === 200, `status=${status}`);
	check('(1) homepage has x-request-id header', Boolean(res.headers.get('x-request-id')));
	check('(1) homepage shows real business count', /23,?090/.test(text), 'looked for 23090');
	check('(1) homepage is not the scaffold', !/Welcome to Astro/i.test(text));
	check(
		'(1) homepage has no "coming soon / not saved yet" strings',
		!/coming soon|not saved yet|no backend yet/i.test(text),
	);
	check('(1) homepage header has no sign-in / sign-up link', !text.includes('href="/login"') && !text.includes('href="/register"') && !/Sign in|Sign up/.test(text));
}

// --- security headers (SEC-11) ---------------------------------------------
// NOTE: `astro dev` does NOT serve vercel.json headers — those are a
// Vercel-edge concern. So: against a local dev server we assert the
// DECLARATIONS in vercel.json; against the production URL we assert
// the LIVE headers. Both must hold in their own environment.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const __root = join(dirname(fileURLToPath(import.meta.url)), '..');
const isProd = BASE.includes('vercel.app');
if (isProd) {
	const { res } = await get('/');
	const csp = res.headers.get('content-security-policy') ?? '';
	check('SEC-11 CSP header present (live)', csp.length > 0);
	check("SEC-11 CSP has object-src 'none' (live)", csp.includes("object-src 'none'"), csp);
	check('SEC-11 CSP has upgrade-insecure-requests (live)', csp.includes('upgrade-insecure-requests'));
	check('SEC-11 X-Frame-Options DENY (live)', res.headers.get('x-frame-options') === 'DENY');
	check('SEC-11 X-Content-Type-Options nosniff (live)', res.headers.get('x-content-type-options') === 'nosniff');
} else {
	const vercelJson = JSON.parse(readFileSync(join(__root, 'vercel.json'), 'utf8'));
	const allHeaders = (vercelJson.headers ?? []).flatMap((h) => h.headers ?? []);
	const cspDecl = allHeaders.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
	check("SEC-11 vercel.json declares CSP with object-src 'none'", cspDecl.includes("object-src 'none'"), cspDecl);
	check('SEC-11 vercel.json declares CSP upgrade-insecure-requests', cspDecl.includes('upgrade-insecure-requests'));
	check(
		'SEC-11 vercel.json declares CSP img-src without broad https:',
		!cspDecl.includes('img-src \'self\' data: https:'),
		cspDecl,
	);
	check(
		'SEC-11 vercel.json declares X-Frame-Options DENY',
		allHeaders.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY'),
	);
	check(
		'SEC-11 vercel.json declares X-Content-Type-Options nosniff',
		allHeaders.some((h) => h.key === 'X-Content-Type-Options' && h.value === 'nosniff'),
	);
	check(
		'SEC-11 live headers NOT checked in dev (Vercel edge only — informational)',
		true,
		'dev server never sends vercel.json headers; verify live with RGP_BASE_URL=https://reviewguru-pakistan.vercel.app',
	);
}

// --- (2) search finds a business -------------------------------------------
{
	const { status, text } = await get('/search?q=monal');
	check('(2) search loads (200)', status === 200, `status=${status}`);
	check('(2) search finds Monal', /Monal/i.test(text));
	const { status: s2, text: t2 } = await get('/search?q=restaurants%20lahore');
	check('(2) search for "restaurants lahore" loads', s2 === 200 && t2.length > 1000);
	// SQLi payload through the search path (SEC-05): must render safely, never error.
	const { status: s3, text: t3 } = await get("/search?q=%27%20OR%20%271%27%3D%271");
	check('(2) SQLi payload in ?q= answers 200, no error page', s3 === 200 && !/error|exception/i.test(t3.slice(0, 200)), `status=${s3}`);
	// Reflected-XSS payloads (SEC-06 / Phase 2 §4 item 2). Astro escapes
	// element text fully and escapes `"` + `&` in attributes; `<`/`>`
	// inside a quoted attribute value are inert text, NOT a tag start —
	// so the correct assertions are: (a) element text is fully escaped,
	// (b) an injected `"` can never break out of an attribute.
	const xss = encodeURIComponent('<script>alert(1)</script>');
	const { status: s4, text: t4 } = await get(`/search?q=${xss}`);
	check(
		'(2) XSS payload in ?q=: element text is escaped (&lt;script&gt;)',
		s4 === 200 && t4.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
		`status=${s4}`,
	);
	const xssQuote = encodeURIComponent('"><svg onload=alert(1)>');
	const { status: s5, text: t5 } = await get(`/search?q=${xssQuote}`);
	check(
		'(2) quote-breakout payload in ?q=: injected " is escaped to &quot;',
		s5 === 200 && t5.includes('&quot;&gt;&lt;svg') && !t5.includes('value="\"><svg'),
		`status=${s5}`,
	);
}

// --- (3) business profile loads --------------------------------------------
{
	const { status, text } = await get('/biz/monal-restaurant-islamabad');
	check('(3) biz page loads (200)', status === 200, `status=${status}`);
	check('(3) biz page shows the business name', /Monal/i.test(text));
	check('(3) biz page shows reviews section', /review/i.test(text));
	const miss = await get('/biz/no-such-business-xyz/');
	check('(3) unknown business is 404', miss.status === 404, `status=${miss.status}`);
	const bad = await get('/this-page-does-not-exist-xyz/');
	check('(3) unknown page is branded 404', bad.status === 404 && !/Welcome to Astro/i.test(bad.text));
	check('(3) biz page links Claim to the claim form, never a login page', text.includes('/claim/monal-restaurant-islamabad') && !text.includes('/login?next=/claim/'));
	check('(3) biz page has no sign-in link', !text.includes('href="/login"') && !/Sign in/.test(text));
}

// --- (6) health + public review read ---------------------------------------
{
	const h = await get('/api/health');
	let health = null;
	try {
		health = JSON.parse(h.text);
	} catch {
		/* ignore */
	}
	check('(6) /api/health 200', h.status === 200, `status=${h.status}`);
	check(
		'(6) /api/health reports fallback (no DATABASE_URL) honestly',
		health?.status === 'degraded' && health?.db === 'fallback',
		`status=${health?.status} db=${health?.db}`,
	);
	check('(6) /api/health counts 23090 businesses', health?.businesses === 23090, `businesses=${health?.businesses}`);
	check('(6) /api/health is no-store', (h.res.headers.get('cache-control') ?? '').includes('no-store'));

	const r = await get('/api/reviews?businessSlug=monal-restaurant-islamabad');
	check(
		'(6) GET /api/reviews degrades to empty list without DB (no 500)',
		r.status === 200 && JSON.parse(r.text).reviews?.length === 0,
		`status=${r.status}`,
	);
	const rBad = await get('/api/reviews?businessSlug=BAD%20SLUG');
	check('(6) GET /api/reviews rejects bad slug (400)', rBad.status === 400, `status=${rBad.status}`);
}

// --- (4) removed login/register/admin routes answer 404 --------------------
{
	for (const path of [
		'/login',
		'/register',
		'/logout',
		'/account',
		'/forgot-password',
		'/reset-password',
		'/verify-email',
		'/admin',
		'/admin/login',
		'/admin/users',
		'/admin/reviews',
	]) {
		const r = await get(path);
		check(`(4) removed page ${path} is 404`, r.status === 404, `status=${r.status}`);
	}
	for (const path of [
		'/api/auth/register',
		'/api/auth/login',
		'/api/auth/logout',
		'/api/auth/me',
		'/api/admin/stats',
		'/api/reviews/1/appeal',
	]) {
		const r = await postJson(path, {});
		check(`(4) removed API ${path} is 404`, r.status === 404, `status=${r.status}`);
	}
	const write = await get('/write-review/monal-restaurant-islamabad');
	check('(4) /write-review loads (200)', write.status === 200, `status=${write.status}`);
	check(
		// In dev no OAuth client exists, so the page honestly says Google
		// sign-in is not set up yet instead of showing the button; with
		// a client configured the button shows instead. Either way there
		// is never a login link.
		'(4) /write-review shows the Google-at-post-time flow, never a login link',
		(/Continue with Google to post/.test(write.text) || /Google sign-in is not set up yet/.test(write.text)) &&
			!write.text.includes('href="/login"') &&
			!write.text.includes('href="/register"'),
	);
	const claim = await get('/claim/monal-restaurant-islamabad');
	check('(4) /claim loads (200)', claim.status === 200, `status=${claim.status}`);
	check('(4) /claim is a form with name + email fields', /claimant-name/.test(claim.text) && /claimant-email/.test(claim.text));
	// Google OAuth not configured in dev: start redirects back honestly.
	const g = await fetch(`${BASE}/api/auth/google?next=/write-review/monal-restaurant-islamabad`, { redirect: 'manual' });
	check(
		'(4) Google start without an OAuth client redirects to the write-review page (302)',
		g.status === 302 && (g.headers.get('location') ?? '').includes('/write-review/monal-restaurant-islamabad?error=google-unavailable'),
		`status=${g.status} location=${g.headers.get('location')}`,
	);
}

// --- CSRF token issuance (write-review page sets the cookie) --------------
let csrfCookie = null;
{
	const page = await get('/write-review/monal-restaurant-islamabad');
	const setCookie = page.res.headers.get('set-cookie') ?? '';
	const m = setCookie.match(/rgp_csrf=([^;]+)/);
	csrfCookie = m ? decodeURIComponent(m[1]) : null;
	check('(4) /write-review sets rgp_csrf cookie', Boolean(csrfCookie));
}

// --- (9) anonymous claim validation + CSRF + honest 503 without DB ---------
{
	const csrfHeaders = csrfCookie
		? { cookie: `rgp_csrf=${csrfCookie}`, 'x-csrf-token': csrfCookie }
		: {};
	const badEmail = await postJson(
		'/api/claims',
		{
			businessSlug: 'monal-restaurant-islamabad',
			claimantName: 'Test Owner',
			claimantEmail: 'notanemail',
			verificationNote: 'I own this restaurant, here is proof.',
		},
		csrfHeaders,
	);
	check('(9) claim rejects a bad email (400)', badEmail.status === 400, `status=${badEmail.status}`);
	const shortNote = await postJson(
		'/api/claims',
		{
			businessSlug: 'monal-restaurant-islamabad',
			claimantName: 'Test Owner',
			claimantEmail: 'owner@example.pk',
			verificationNote: 'short',
		},
		csrfHeaders,
	);
	check('(9) claim rejects a short verification note (400)', shortNote.status === 400, `status=${shortNote.status}`);
	const noCsrf = await postJson('/api/claims', {
		businessSlug: 'monal-restaurant-islamabad',
		claimantName: 'Test Owner',
		claimantEmail: 'owner@example.pk',
		verificationNote: 'I own this restaurant, here is proof.',
	});
	check('(9) claim without CSRF is 403', noCsrf.status === 403, `status=${noCsrf.status}`);
	if (csrfCookie) {
		const withCsrf = await postJson(
			'/api/claims',
			{
				businessSlug: 'monal-restaurant-islamabad',
				claimantName: 'Test Owner',
				claimantEmail: 'owner@example.pk',
				verificationNote: 'I own this restaurant, here is proof.',
			},
			{ cookie: `rgp_csrf=${csrfCookie}`, 'x-csrf-token': csrfCookie },
		);
		check(
			'(9) claim with valid CSRF but no DB answers honest 503 (never 500)',
			withCsrf.status === 503 && /being set up/i.test(withCsrf.json?.error ?? ''),
			`status=${withCsrf.status} error=${withCsrf.json?.error ?? ''}`,
		);
	} else {
		check('(9) claim with valid CSRF but no DB answers honest 503', false, 'no CSRF cookie to test with');
	}
}

// --- write paths without an identity: 401/403 before any DB touch ---------
{
	const review = await postJson('/api/reviews', {
		businessSlug: 'monal-restaurant-islamabad',
		rating: 5,
		body: 'x'.repeat(50),
	});
	check('(6) POST /api/reviews without Google sign-in is 401', review.status === 401, `status=${review.status}`);
	const report = await postJson('/api/reviews/1/report', { reason: 'spam' });
	check('(8) POST /api/reviews/1/report without CSRF is 403', report.status === 403, `status=${report.status}`);
	const helpful = await postJson('/api/reviews/1/helpful', { vote: 1 });
	check('POST /api/reviews/1/helpful without CSRF is 403', helpful.status === 403, `status=${helpful.status}`);
	if (csrfCookie) {
		const headers = { cookie: `rgp_csrf=${csrfCookie}`, 'x-csrf-token': csrfCookie };
		const helpfulDb = await postJson('/api/reviews/1/helpful', { vote: 1 }, headers);
		check(
			'POST /api/reviews/1/helpful with CSRF but no DB answers honest 503',
			helpfulDb.status === 503,
			`status=${helpfulDb.status}`,
		);
		const badVote = await postJson('/api/reviews/1/helpful', { vote: 5 }, headers);
		check('POST /api/reviews/1/helpful rejects a bad vote (400)', badVote.status === 400, `status=${badVote.status}`);
		const badReason = await postJson('/api/reviews/1/report', { reason: 'nonsense' }, headers);
		check('POST /api/reviews/1/report rejects a bad reason (400)', badReason.status === 400, `status=${badReason.status}`);
		const reportDb = await postJson('/api/reviews/1/report', { reason: 'spam' }, headers);
		check(
			'POST /api/reviews/1/report with CSRF but no DB answers honest 503',
			reportDb.status === 503,
			`status=${reportDb.status}`,
		);
	}
}

// --- invalid JSON body -------------------------------------------------------
{
	const headers = { 'content-type': 'application/json' };
	if (csrfCookie) {
		headers.cookie = `rgp_csrf=${csrfCookie}`;
		headers['x-csrf-token'] = csrfCookie;
	}
	const bad = await fetch(`${BASE}/api/claims`, {
		method: 'POST',
		headers,
		body: '{not json',
	});
	check('malformed JSON body is 400 (never 500)', bad.status === 400, `status=${bad.status}`);
}

// --- summary -----------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(
	`\n${passed}/${results.length} passed${failed.length > 0 ? ` — FAILURES: ${failed.map((f) => f.name).join('; ')}` : ''}`,
);
if (failed.length > 0) process.exit(1);
