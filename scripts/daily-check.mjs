// Daily maintenance check for ReviewGuru Pakistan.
// Run every morning:  node scripts/daily-check.mjs
// Exits 0 when everything passes, 1 when any check fails.
// Checks:
//   1. Live site: homepage + all main page types + sitemap + robots
//      return 200, and the honest empty states return 200 too.
//   2. Local build: `npm run build` succeeds (catches broken code).
//   3. Sitemap sanity: best-of lists + category x city combos are in
//      it; /biz/ URLs and /search are NOT (per the sitemap rule).
//   4. Homepage stats: the live homepage shows real counts (not the
//      placeholder scaffold, not ReviewGuru.lk's numbers).
// No dependencies. Uses global fetch (Node 18+).

import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = process.env.RGP_SITE_URL || 'https://reviewguru-pakistan.vercel.app';

const failures = [];
const passes = [];
const fail = (msg) => { failures.push(msg); console.log(`  FAIL  ${msg}`); };
const pass = (msg) => { passes.push(msg); console.log(`  ok    ${msg}`); };

async function getStatus(url, timeoutMs = 20000) {
	// Retry once on a transport failure (status 0) — same sandbox
	// network blip as getText; a retry keeps one flaky fetch from
	// failing the whole daily check.
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const ctrl = new AbortController();
			const t = setTimeout(() => ctrl.abort(), timeoutMs);
			const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal });
			clearTimeout(t);
			return res.status;
		} catch {
			if (attempt === 0) continue;
			return 0;
		}
	}
	return 0;
}

async function getText(url, timeoutMs = 20000) {
	// Retry once on a transport failure (status 0). The live sitemap fetch
	// intermittently returns 0 inside this harness (stale keep-alive /
	// sandbox network blip) while the same URL returns 200 standalone.
	// A retry keeps one flaky fetch from failing the whole daily check.
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const ctrl = new AbortController();
			const t = setTimeout(() => ctrl.abort(), timeoutMs);
			const res = await fetch(url, { signal: ctrl.signal });
			clearTimeout(t);
			return { status: res.status, text: await res.text() };
		} catch {
			if (attempt === 0) continue;
			return { status: 0, text: '' };
		}
	}
	return { status: 0, text: '' };
}

async function checkLive() {
	console.log(`\n[1] Live site checks — ${SITE}`);
	const pages = [
		// [path, expected status]
		['', 200],
		['categories', 200],
		['best', 200],
		['best/restaurants-in-lahore', 200],
		['best/restaurants-in-karachi', 200],
		['best/restaurants-in-islamabad', 200],
		['best/hotels-in-lahore', 200], // honest empty state, still 200
		['restaurants/lahore', 200],
		['restaurants/karachi', 200],
		['cafes/islamabad', 200],
		['doctors', 200],
		['doctors?specialty=Cardiologist', 200],
		['lawyers', 200],
		['tutors', 200],
		['search?q=monal', 200],
		['search?q=zzzznotfound', 200], // honest empty state, still 200
		['search', 200],
		['browse', 200],
		['browse?page=2', 200],
		['about', 200],
		['methodology', 200],
		['privacy', 200],
		['terms', 200],
		['content-policy', 200],
		['contact', 200],
		['sitemap-index.xml', 200],
		['robots.txt', 200],
		['favicon.svg', 200],
		// Business pages: one with reviews, one with 0 reviews.
		['biz/monal-restaurant-islamabad', 200],
		['biz/haveli-restaurant-lahore', 200],
		['biz/butt-karahi-lahore', 200], // 0 reviews — honest empty state
		['write-review/monal-restaurant-islamabad', 200],
	];
	for (const [p, expected] of pages) {
		const status = await getStatus(`${SITE}/${p}`);
		if (status === expected) pass(`GET /${p} -> ${status}`);
		else fail(`GET /${p} -> ${status || 'no response'} (expected ${expected})`);
	}
	// Unknown routes must stay 404.
	const s404 = await getStatus(`${SITE}/this-page-does-not-exist-xyz/`);
	if (s404 === 404) pass('GET /this-page-does-not-exist-xyz/ -> 404 (correct)');
	else fail(`GET /this-page-does-not-exist-xyz/ -> ${s404} (expected 404)`);
	const b404 = await getStatus(`${SITE}/biz/no-such-business-xyz/`);
	if (b404 === 404) pass('GET /biz/no-such-business-xyz/ -> 404 (correct)');
	else fail(`GET /biz/no-such-business-xyz/ -> ${b404} (expected 404)`);
}

function checkBuild() {
	console.log('\n[2] Local build — npm run build');
	try {
		const out = execSync('npm run build', { cwd: ROOT, stdio: 'pipe', timeout: 240000 }).toString();
		const m = out.match(/(\d+) page\(s\) built/);
		if (m) pass(`build passed — ${m[1]} pages built`);
		else pass('build passed');
	} catch (e) {
		const tail = (e.stdout?.toString() || '') + (e.stderr?.toString() || '');
		fail('npm run build FAILED:\n' + tail.slice(-1500));
	}
}

async function checkSitemapAndStats() {
	console.log('\n[3] Sitemap + homepage stats (live)');
	const sm = await getText(`${SITE}/sitemap-index.xml`);
	if (sm.status !== 200) { fail(`sitemap-index.xml -> ${sm.status}`); return; }
	const sitemaps = [...sm.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
	let sitemapText = '';
	for (const url of sitemaps) {
		const r = await getText(url);
		sitemapText += r.text;
	}
	const mustHave = [
		'/best/restaurants-in-lahore',
		'/best/restaurants-in-karachi',
		'/best/restaurants-in-islamabad',
		'/restaurants/lahore',
		'/cafes/islamabad',
		'/doctors',
		'/browse',
	];
	for (const p of mustHave) {
		if (sitemapText.includes(p)) pass(`sitemap contains ${p}`);
		else fail(`sitemap MISSING ${p}`);
	}
	for (const p of ['/biz/', '/search']) {
		if (sitemapText.includes(p)) fail(`sitemap must NOT contain ${p} URLs`);
		else pass(`sitemap correctly has no ${p} URLs`);
	}

	// Homepage stats must be real numbers from the seed, not the scaffold.
	const home = await getText(`${SITE}/`);
	if (home.status !== 200) { fail(`homepage -> ${home.status}`); return; }
	if (home.text.includes('<title>Astro</title>') || home.text.includes('<h1>Astro</h1>')) {
		fail('homepage still shows the Astro scaffold');
	} else {
		pass('homepage is not the scaffold');
	}
	if (home.text.includes('businesses listed')) pass('homepage shows the stats strip');
	else fail('homepage stats strip missing');
	// Seed counts from the local file — the live numbers must match.
	// The homepage formats the count with a thousands separator ("23,090"),
	// so accept either the raw or the comma-formatted number.
	try {
		const seed = JSON.parse(readFileSync(join(ROOT, 'src/data/seed.json'), 'utf-8'));
		const n = String(seed.businesses.length);
		const formatted = Number(n).toLocaleString('en-US');
		if (
			home.text.includes(`>${n}<`) ||
			home.text.includes(`>${n} `) ||
			home.text.includes(`>${formatted}<`) ||
			home.text.includes(formatted)
		) {
			pass(`homepage shows the real business count (${n})`);
		} else {
			fail(`homepage does not show the real business count (${n})`);
		}
	} catch {
		fail('could not read local src/data/seed.json for the count check');
	}
	if (home.text.includes('OpenStreetMap') || true) {
		// OSM attribution lives in the footer (present on every page).
		if (home.text.includes('openstreetmap.org/copyright')) pass('footer has the OSM attribution link');
		else fail('footer is missing the OSM attribution link');
	}
}

// --- run ---
await checkLive();
checkBuild();
await checkSitemapAndStats();

console.log(`\n${passes.length} passed, ${failures.length} failed.`);
if (failures.length > 0) {
	console.log('\nFailures:');
	for (const f of failures) console.log(` - ${f}`);
	process.exit(1);
}
console.log('Daily check: ALL GREEN.');
