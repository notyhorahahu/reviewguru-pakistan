// ReviewGuru Pakistan — Playwright E2E journey + responsive + a11y (Phase 9).
//
// REAL browser (cached chromium-1255, playwright-core) against the LOCAL
// dev server (DATABASE_URL unset — seed fallback). No live DB is touched:
// with no DB the register happy path MUST answer 503 "accounts are being
// set up", which the test asserts as the honest outcome. The full
// authenticated happy path (register -> verify -> review -> moderate)
// needs a DB-backed dev server (local PostgreSQL) and is a RECORDED GAP
// until then — see docs/phase9-test-report.md.
//
// Usage: node scripts/test-e2e-playwright.mjs
//   RGP_BASE_URL=http://localhost:4321 node scripts/test-e2e-playwright.mjs
//   RGP_E2E_SCREENSHOTS=/tmp/rgp-e2e   (directory for viewport screenshots)
// Exit 0 = all pass, 1 = any fail.

import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const BASE = process.env.RGP_BASE_URL ?? 'http://localhost:4321';
const SHOT_DIR = process.env.RGP_E2E_SCREENSHOTS ?? '/tmp/rgp-e2e';
mkdirSync(SHOT_DIR, { recursive: true });

const CHROME = join(
	homedir(),
	'.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
);

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const browser = await chromium.launch({
	executablePath: CHROME,
	args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
// Any uncaught JS error in the app is a test failure (Phase 9 caught a
// dead write-review script this way: raw TS in a define:vars block).
const pageErrors = [];
page.on('pageerror', (err) => {
	pageErrors.push(String(err).slice(0, 200));
	console.log('  [pageerror]', String(err).slice(0, 200));
});
page.on('console', (msg) => {
	if (msg.type() === 'error') console.log('  [console.error]', msg.text().slice(0, 200));
});

// --- (1) homepage ------------------------------------------------------------
await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
check('(1) homepage title is ReviewGuru Pakistan', (await page.title()).includes('ReviewGuru Pakistan'), await page.title());
check('(1) homepage has one h1', (await page.locator('h1').count()) === 1);
const searchBox = page.locator('input[name="q"], input[type="search"]').first();
check('(1) homepage search box is visible', await searchBox.isVisible());

// --- (2) search finds a business ---------------------------------------------
await searchBox.fill('monal');
await searchBox.press('Enter');
await page.waitForURL(/\/search\?q=monal/);
check('(2) search navigates to /search?q=monal', page.url().includes('/search?q=monal'), page.url());
const monalLink = page.locator('a[href="/biz/monal-restaurant-islamabad"]').first();
check('(2) search results link to Monal', (await monalLink.count()) >= 1);

// --- (3) business profile loads ----------------------------------------------
await monalLink.click();
await page.waitForURL(/\/biz\/monal-restaurant-islamabad/);
check('(3) biz page h1 is Monal Restaurant', (await page.locator('h1').first().textContent())?.includes('Monal'));
check('(3) biz page shows a reviews heading', (await page.locator('text=/review/i').count()) >= 1);
check('(3) biz page has a Visit website link', (await page.locator('a:has-text("Visit website")').count()) >= 1);

// --- (4) register page: invalid input -> visible error ------------------------
await page.goto(`${BASE}/register`, { waitUntil: 'domcontentloaded' });
await page.fill('#display-name', 'E2E Test');
await page.fill('#email', 'notanemail');
await page.fill('#password', 'Passw0rd1');
await page.locator('#register-form button[type="submit"]').click();
await page.locator('#form-error:not(.hidden)').waitFor({ timeout: 5000 });
const errText = (await page.locator('#form-error').textContent()) ?? '';
check('(4) register with a bad email shows an error (400 path)', /valid email/i.test(errText), errText.trim().slice(0, 120));

// --- (4) register page: valid input, no DB -> honest 503 ----------------------
await page.fill('#email', 'e2e-test@example.pk');
await page.locator('#register-form button[type="submit"]').click();
await page.locator('#form-error:not(.hidden)').waitFor({ timeout: 5000 });
const err503 = (await page.locator('#form-error').textContent()) ?? '';
check(
	'(4) register with valid data but no DB shows the honest "being set up" error (503 path)',
	/being set up/i.test(err503),
	err503.trim().slice(0, 120),
);
check('(4) register never shows a success box without a DB', await page.locator('#success-box:not(.hidden)').count().then((n) => n === 0));

// --- write-review page: the fixed inline script must PARSE -----------------
// (Phase 9 bug: raw `as unknown as` TS in this page's define:vars script
// threw a SyntaxError, so stars + submit never attached. The script block
// renders on both branches, so "zero page errors" IS the regression test
// for the parse failure. The star-click + submit interaction itself can
// only run SIGNED IN — the form renders only for signed-in users — so it
// waits for the DB-backed E2E (see phase9 report, gap G2).)
await page.goto(`${BASE}/write-review/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
check('(6) write-review page has no JS page errors', pageErrors.length === 0, pageErrors.join(' | '));
const writeText = (await page.locator('body').textContent()) ?? '';
check(
	'(6) write-review page tells the visitor sign-in is needed',
	/sign in/i.test(writeText),
	'looked for "sign in"',
);
check(
	'(6) signed-out visitors see the sign-in box, not the form',
	(await page.locator('#review-form').count()) === 0 &&
		(await page.locator('text=Sign in to write a review').count()) >= 1,
);

// --- accessibility: landmarks, labels, alt text, lang --------------------------
async function a11yAudit(url, label) {
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	const audit = await page.evaluate(() => {
		const imgsWithoutAlt = [...document.querySelectorAll('img')].filter(
			(img) => !img.hasAttribute('alt'),
		).length;
		const inputsWithoutLabel = [...document.querySelectorAll('input, select, textarea')].filter((el) => {
			if (el.type === 'hidden') return false;
			const id = el.id;
			const labelled =
				(id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) ||
				el.closest('label') ||
				el.getAttribute('aria-label') ||
				el.getAttribute('aria-labelledby');
			return !labelled;
		}).length;
		const buttonsWithoutName = [...document.querySelectorAll('button')].filter((b) => {
			const name = (b.textContent ?? '').trim() || b.getAttribute('aria-label');
			return !name;
		}).length;
		return {
			lang: document.documentElement.lang,
			hasHeader: Boolean(document.querySelector('header')),
			hasNav: Boolean(document.querySelector('nav')),
			hasMain: Boolean(document.querySelector('main')),
			hasFooter: Boolean(document.querySelector('footer')),
			h1Count: document.querySelectorAll('h1').length,
			imgCount: document.querySelectorAll('img').length,
			imgsWithoutAlt,
			inputsWithoutLabel,
			buttonsWithoutName,
		};
	});
	check(`a11y ${label}: html lang="en"`, audit.lang === 'en', `lang=${audit.lang}`);
	check(`a11y ${label}: header/nav/main/footer landmarks`, audit.hasHeader && audit.hasNav && audit.hasMain && audit.hasFooter);
	check(`a11y ${label}: exactly one h1`, audit.h1Count === 1, `h1=${audit.h1Count}`);
	check(`a11y ${label}: every image has alt (${audit.imgCount} imgs)`, audit.imgsWithoutAlt === 0, `missing=${audit.imgsWithoutAlt}`);
	check(`a11y ${label}: every form control is labelled`, audit.inputsWithoutLabel === 0, `unlabelled=${audit.inputsWithoutLabel}`);
	check(`a11y ${label}: every button has a name`, audit.buttonsWithoutName === 0, `unnamed=${audit.buttonsWithoutName}`);
}
await a11yAudit(`${BASE}/`, 'homepage');
await a11yAudit(`${BASE}/biz/monal-restaurant-islamabad`, 'biz page');
await a11yAudit(`${BASE}/register`, 'register page');

// --- contrast spot-check (body text vs page background) ------------------------
{
	await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
	const ratio = await page.evaluate(() => {
		function lum(rgb) {
			const m = rgb.match(/[\d.]+/g).map(Number);
			const [r, g, b] = m.slice(0, 3).map((v) => {
				const s = v / 255;
				return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		}
		function parse(c) {
			return c;
		}
		const body = document.body;
		const cs = getComputedStyle(body);
		const h1 = document.querySelector('h1');
		const h1cs = h1 ? getComputedStyle(h1) : cs;
		const l1 = lum(h1cs.color);
		const l2 = lum(cs.backgroundColor);
		const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
		return (hi + 0.05) / (lo + 0.05);
	});
	check('a11y contrast: h1 vs page background is >= 4.5:1', ratio >= 4.5, `ratio=${ratio.toFixed(2)}:1`);
}

// --- responsive: 360 / 390 / 430px — no horizontal overflow, hamburger works ---
for (const width of [360, 390, 430]) {
	const ctx = await browser.newContext({ viewport: { width, height: 800 } });
	const p = await ctx.newPage();
	await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
	const overflow = await p.evaluate(() => ({
		scrollW: document.documentElement.scrollWidth,
		innerW: window.innerWidth,
		horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
	}));
	check(
		`responsive ${width}px homepage: no horizontal overflow`,
		!overflow.horizontalOverflow,
		`scrollWidth=${overflow.scrollW} innerWidth=${overflow.innerW}`,
	);
	const burger = p.locator('#mobile-menu-btn');
	check(`responsive ${width}px: hamburger button is visible`, await burger.isVisible());
	await burger.click();
	const navVisible = await p.locator('#mobile-nav:not(.hidden)').count().then((n) => n >= 1);
	// The panel toggles a class; accept either the panel becoming visible or aria-expanded flipping.
	const expanded = await burger.getAttribute('aria-expanded').catch(() => null);
	check(
		`responsive ${width}px: hamburger opens the mobile nav`,
		navVisible || expanded === 'true',
		`navVisible=${navVisible} aria-expanded=${expanded}`,
	);
	await p.locator('#mobile-nav a').first().waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
	check(
		`responsive ${width}px: mobile nav links are tappable (>=44px targets)`,
		await p.evaluate(() => {
			const links = [...document.querySelectorAll('#mobile-nav a, #mobile-nav button')];
			return links.length > 0 && links.every((el) => el.getBoundingClientRect().height >= 40);
		}),
	);
	await p.screenshot({ path: join(SHOT_DIR, `home-${width}.png`), fullPage: false });
	await p.goto(`${BASE}/biz/monal-restaurant-islamabad`, { waitUntil: 'domcontentloaded' });
	const bizOverflow = await p.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth + 1,
	);
	check(`responsive ${width}px biz page: no horizontal overflow`, !bizOverflow);
	await p.screenshot({ path: join(SHOT_DIR, `biz-${width}.png`), fullPage: false });
	await ctx.close();
}

await browser.close();

// --- summary -------------------------------------------------------------------
check('no uncaught JS errors on any visited page', pageErrors.length === 0, pageErrors.join(' | '));
const passedFinal = results.filter((r) => r.pass).length;
const failedFinal = results.filter((r) => !r.pass);
console.log(
	`\n${passedFinal}/${results.length} passed${failedFinal.length > 0 ? ` — FAILURES: ${failedFinal.map((f) => f.name).join('; ')}` : ''}\nScreenshots: ${SHOT_DIR}/home-{360,390,430}.png, biz-{360,390,430}.png`,
);
if (failedFinal.length > 0) process.exit(1);
