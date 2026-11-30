// @ts-check
import { defineConfig } from 'astro/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';

// ReviewGuru Pakistan — same-to-same clone of ReviewGuru.lk for Pakistan.
// Same stack as Rozgar Raasta Pakistan: Astro 7 + Tailwind v4, Vercel
// free hosting, Neon Postgres free (DATABASE_URL env var). Public pages
// are server-rendered (prerender = false) so DB-backed listings appear
// at once; the sitemap integration therefore needs customPages for the
// dynamic routes.
//
// SITEMAP RULE (Kalu's update, 30 Nov 2026): do NOT list the thousands
// of /biz URLs — biz pages are discoverable via the browse pages and
// internal links. customPages covers the static pages, the best-of
// lists with >= 1 qualifying business (min 3 reviews), and the
// category x city combos with >= 1 business. The lists are computed
// from src/data/seed.json at config time, so they stay correct as the
// seed grows in batches. /search is never in the sitemap.
const SITE = 'https://reviewguru-pakistan.vercel.app';

function customPages() {
	// NOTE: /best, /doctors, /lawyers, /tutors, /browse and /categories
	// are NOT listed here — the sitemap integration already discovers
	// those server routes itself (with a trailing slash). Listing them
	// again would duplicate them.
	const pages = [];
	try {
		const seed = JSON.parse(
			readFileSync(fileURLToPath(new URL('./src/data/seed.json', import.meta.url)), 'utf-8'),
		);
		const businesses = seed.businesses ?? [];
		const reviewCounts = new Map();
		for (const r of seed.reviews ?? []) {
			reviewCounts.set(r.businessSlug, (reviewCounts.get(r.businessSlug) ?? 0) + 1);
		}
		const combos = new Map();
		for (const b of businesses) {
			const key = `${b.category}|${b.city}`;
			const entry = combos.get(key) ?? { category: b.category, city: b.city, qualifying: 0 };
			if ((reviewCounts.get(b.slug) ?? 0) >= 3) entry.qualifying += 1;
			combos.set(key, entry);
		}
		for (const { category, city, qualifying } of combos.values()) {
			pages.push(`${SITE}/${category}/${city}`);
			if (qualifying >= 1) {
				pages.push(`${SITE}/best/${category}-in-${city}`);
			}
		}
	} catch {
		// Seed file missing/unreadable — sitemap still has the static pages.
	}
	return pages;
}

export default defineConfig({
	site: SITE,
	adapter: vercel(),
	integrations: [
		sitemap({
			// Phase 8: keep private/auth pages out of the sitemap — they
			// must never be indexed. /logout is a redirect-only route.
			// /search was already excluded; /admin never existed.
			filter: (page) =>
				!page.includes('/admin') &&
				!page.includes('/search') &&
				!page.includes('/account') &&
				!page.includes('/login') &&
				!page.includes('/logout') &&
				!page.includes('/register') &&
				!page.includes('/forgot-password') &&
				!page.includes('/reset-password') &&
				!page.includes('/verify-email'),
			// Phase 8: sitemap URLs must match the canonical URLs —
			// no trailing slash (except the root). @astrojs/sitemap
			// emits prerendered static pages with a trailing slash
			// (/about/) while canonicals + internal links use /about.
			serialize: (item) => ({
				...item,
				url:
					item.url !== `${SITE}/` && item.url.endsWith('/')
						? item.url.slice(0, -1)
						: item.url,
			}),
			customPages: customPages(),
		}),
	],
	vite: {
		plugins: [tailwindcss()],
	},
});
