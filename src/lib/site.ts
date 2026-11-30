// ReviewGuru Pakistan — shared helpers for the data-driven pages.
// Nothing here touches the DB layer or the seed file's contents; it only
// reads through the public content.ts API, plus one bulk read-only
// aggregate query (used ONLY to sort browse lists that must include
// 0-review businesses, which the min-3 ranking API cannot return).
// No fabricated data anywhere: every number comes from content.ts.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { query } from './db';
import { getBestOf, getBusinesses, getProfessionals, setDbDegraded } from './content';
import { getHiddenBusinessSlugs } from './moderation';
import { logWarn } from './logger';
import { bayesianScore } from './ranking';
import type { Business, Professional, ProfessionalType } from './types';

// ---------------------------------------------------------------------------
// Category cover photos (real, freely licensed — see docs/image-sources.md).
// Used as the fallback cover when a business has no coverImage of its
// own (21 businesses have one; the rest fall back to their category
// cover, and BusinessCard renders an icon placeholder only when a
// category has no cover at all).
// ---------------------------------------------------------------------------

export const CATEGORY_COVERS: Record<string, string> = {
	restaurants: '/images/categories/restaurants.jpg',
	cafes: '/images/categories/cafes.jpg',
	hotels: '/images/categories/hotels.jpg',
	'beauty-spa': '/images/categories/beauty-spa.jpg',
	shopping: '/images/categories/shopping.jpg',
	'health-medical': '/images/categories/health-medical.jpg',
	education: '/images/categories/education.jpg',
	services: '/images/categories/services.jpg',
	automotive: '/images/categories/automotive.jpg',
	'bars-nightlife': '/images/categories/bars-nightlife.jpg',
	'courier-delivery': '/images/categories/courier-delivery.jpg',
	'legal-services': '/images/categories/legal-services.jpg',
	'sports-fitness': '/images/categories/sports-fitness.jpg',
	'tours-activities': '/images/categories/tours-activities.jpg',
	'weddings-events': '/images/categories/weddings-events.jpg',
	professionals: '/images/categories/professionals.jpg',
};

export function categoryCover(categorySlug: string): string | null {
	return CATEGORY_COVERS[categorySlug] ?? null;
}

/** Google Maps search link built from the real published address. */
export function mapsUrl(name: string, address: string): string {
	return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}`)}`;
}

/** JSON-LD safe string: escape < so a </script> can never break out. */
export function jsonLd(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c');
}

/** Format a YYYY-MM-DD date as "30 Nov 2026" (en-GB, no time invented). */
export function formatDate(iso: string): string {
	const d = new Date(`${iso}T00:00:00`);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
	});
}

// ---------------------------------------------------------------------------
// Pagination — 50 per page, ?page=N, server-rendered.
// Never render tens of thousands of rows on one page.
// ---------------------------------------------------------------------------

export const PER_PAGE = 50;

export interface Page<T> {
	items: T[];
	page: number;
	totalPages: number;
	total: number;
}

export function pageFromUrl(url: URL): number {
	const n = Number(url.searchParams.get('page') ?? '1');
	return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

export function paginate<T>(all: T[], page: number, perPage: number = PER_PAGE): Page<T> {
	const total = all.length;
	const totalPages = Math.max(1, Math.ceil(total / perPage));
	const safePage = Math.min(page, totalPages);
	const start = (safePage - 1) * perPage;
	return {
		items: all.slice(start, start + perPage),
		page: safePage,
		totalPages,
		total,
	};
}

/** Build a ?page=N link that keeps the other query params (e.g. ?q=, ?specialty=). */
export function pageLink(url: URL, page: number): string {
	const params = new URLSearchParams(url.searchParams);
	if (page <= 1) params.delete('page');
	else params.set('page', String(page));
	const qs = params.toString();
	return `${url.pathname}${qs ? `?${qs}` : ''}`;
}

// ---------------------------------------------------------------------------
// Bulk review aggregates — one read, used ONLY to sort browse lists.
// getBestOf()/rankBusinesses() enforce min-3 and drop 0-review businesses,
// so a browse list (which must include them, sorted by bayesianScore)
// cannot be built from that API. This reads the same two sources
// content.ts reads, in the same order (DB first, seed file second), and
// returns only counts + sums — no business data is invented.
// ---------------------------------------------------------------------------

export interface ReviewAggregate {
	count: number;
	/** Plain arithmetic mean, 0 when there are no reviews. */
	avg: number;
}

export interface ReviewAggregates {
	bySlug: Map<string, ReviewAggregate>;
	/** Global mean across ALL reviews, 0 when there are none. */
	globalMean: number;
}

export async function getReviewAggregates(): Promise<ReviewAggregates> {
	const empty: ReviewAggregates = { bySlug: new Map(), globalMean: 0 };
	// 1) DB, one GROUP BY query. Approved-only (migration 005): pending /
	// rejected / hidden reviews must never count. If the status column
	// does not exist yet (migration 005 not applied), retry without the
	// filter — a missing column means no native reviews exist yet, so the
	// plain count is exactly the approved google-maps imports.
	try {
		let res: { rows: Array<{ business_slug: string; n: string; avg: string }> };
		try {
			res = await query<{ business_slug: string; n: string; avg: string }>(
				"SELECT business_slug, COUNT(*) AS n, AVG(rating) AS avg FROM reviews WHERE status IS NULL OR status = 'approved' GROUP BY business_slug",
			);
		} catch (err) {
			const code =
				typeof err === 'object' && err !== null && 'code' in err
					? (err as { code?: unknown }).code
					: undefined;
			if (code !== '42703') throw err;
			res = await query<{ business_slug: string; n: string; avg: string }>(
				'SELECT business_slug, COUNT(*) AS n, AVG(rating) AS avg FROM reviews GROUP BY business_slug',
			);
		}
		if (res.rows.length > 0 || (await dbHasBusinesses())) {
			const bySlug = new Map<string, ReviewAggregate>();
			let totalSum = 0;
			let totalCount = 0;
			for (const row of res.rows) {
				const count = Number(row.n);
				const avg = Number(row.avg);
				bySlug.set(row.business_slug, { count, avg });
				totalSum += avg * count;
				totalCount += count;
			}
			setDbDegraded(false);
			return {
				bySlug,
				globalMean: totalCount > 0 ? totalSum / totalCount : 0,
			};
		}
	} catch (err) {
		// DB unreachable / unset — LOUD fallback (SEC-03/SEC-09): log
		// the real error and set the degraded flag, then fall through
		// to the seed file. Never silent again.
		setDbDegraded(true);
		logWarn('db_fallback: getReviewAggregates DB read failed, serving seed aggregates', {
			route: 'site.getReviewAggregates',
		}, err);
	}
	// 2) Seed file.
	try {
		const path = fileURLToPath(new URL('../data/seed.json', import.meta.url));
		const parsed = JSON.parse(readFileSync(path, 'utf-8')) as {
			reviews?: Array<{ businessSlug: string; rating: number }>;
		};
		const bySlug = new Map<string, ReviewAggregate>();
		let totalSum = 0;
		let totalCount = 0;
		for (const r of parsed.reviews ?? []) {
			const cur = bySlug.get(r.businessSlug);
			if (cur) {
				cur.avg = (cur.avg * cur.count + r.rating) / (cur.count + 1);
				cur.count += 1;
			} else {
				bySlug.set(r.businessSlug, { count: 1, avg: r.rating });
			}
			totalSum += r.rating;
			totalCount += 1;
		}
		return { bySlug, globalMean: totalCount > 0 ? totalSum / totalCount : 0 };
	} catch (err) {
		logWarn('seed_load_failed: getReviewAggregates could not read seed file', {
			route: 'site.getReviewAggregates',
		}, err);
		return empty;
	}
}

async function dbHasBusinesses(): Promise<boolean> {
	try {
		const res = await query<{ n: string }>(
			'SELECT COUNT(*) AS n FROM businesses',
		);
		return Number(res.rows[0]?.n ?? 0) > 0;
	} catch {
		return false;
	}
}

/**
 * Sort a browse list by Bayesian score (highest first), including
 * 0-review businesses (their Bayesian score is the global mean, per
 * ranking.ts — they tie and fall back to name order). Ties break by
 * name so the order is stable.
 */
export function sortByBayesian(
	businesses: Business[],
	aggregates: ReviewAggregates,
): Business[] {
	const score = (b: Business): number => {
		const agg = aggregates.bySlug.get(b.slug);
		if (!agg || agg.count === 0) return aggregates.globalMean;
		return bayesianScore(agg.avg, agg.count, aggregates.globalMean);
	};
	return [...businesses].sort((a, b) => {
		const diff = score(b) - score(a);
		if (diff !== 0) return diff;
		return a.name.localeCompare(b.name);
	});
}

/**
 * Attach real review aggregates (count + average) to plain Business
 * objects so cards can render true ratings. Reviews themselves are
 * not attached (cards never render them) and starCounts stay zeroed —
 * they are only used by the rating-distribution bars, which these
 * list pages do not show.
 */
export function attachAggregates(
	businesses: Business[],
	aggregates: ReviewAggregates,
): import('./types').BusinessWithReviews[] {
	return businesses.map((b) => {
		const agg = aggregates.bySlug.get(b.slug);
		return {
			...b,
			reviews: [],
			averageRating: agg?.avg ?? 0,
			reviewCount: agg?.count ?? 0,
			bayesianScore: agg
				? bayesianScore(agg.avg, agg.count, aggregates.globalMean)
				: aggregates.globalMean,
			starCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
		};
	});
}

// ---------------------------------------------------------------------------
// Best-of list summaries — every category×city combo that has at least
// one qualifying business (min 3 reviews). Used by the homepage and the
// /best index so both pages agree on which lists exist.
// ---------------------------------------------------------------------------

export interface BestListSummary {
	category: string;
	city: string;
	count: number;
	topName: string;
	topRating: number;
	/** Total reviews across the ranked businesses. */
	totalReviews: number;
	/** Mean of the ranked businesses' average ratings. */
	meanRating: number;
}

export async function getBestListSummaries(): Promise<BestListSummary[]> {
	const businesses = await getBusinesses();
	const combos: Array<{ category: string; city: string }> = [];
	for (const b of businesses) {
		if (!combos.some((c) => c.category === b.category && c.city === b.city)) {
			combos.push({ category: b.category, city: b.city });
		}
	}
	// Fetch the hidden set ONCE and share it across every combo so
	// getBestOf does not run one extra query per combo (Phase 6).
	const hidden = await getHiddenBusinessSlugs();
	const summaries: BestListSummary[] = [];
	for (const combo of combos) {
		const ranked = await getBestOf(combo.category, combo.city, 15, hidden);
		if (ranked.length === 0) continue;
		const totalReviews = ranked.reduce((t, b) => t + b.reviewCount, 0);
		const meanRating =
			ranked.reduce((t, b) => t + b.averageRating, 0) / ranked.length;
		summaries.push({
			category: combo.category,
			city: combo.city,
			count: ranked.length,
			topName: ranked[0].name,
			topRating: ranked[0].averageRating,
			totalReviews,
			meanRating,
		});
	}
	return summaries;
}

// ---------------------------------------------------------------------------
// Professional directories — one loader for /doctors, /lawyers, /tutors.
// Filters: ?specialty= (specialty / practice area / subject) and ?city=.
// Institution → /biz link map: only when the institution's exact name
// matches a business listing (otherwise the card has no link, never a
// 404). The seed has no per-professional reviews, so no review counts
// are computed or shown anywhere.
// ---------------------------------------------------------------------------

export interface CityGroup {
	city: string;
	cityName: string;
	count: number;
	specialties: Array<{ name: string; count: number }>;
}

export interface ProfessionalDirectoryData {
	professionals: Professional[];
	page: number;
	totalPages: number;
	total: number;
	activeFilter: string | null;
	activeCity: string | null;
	cityGroups: CityGroup[];
	specialtyCounts: Map<string, number>;
	institutionBiz: Record<string, string>;
}

export async function loadProfessionalDirectory(
	type: ProfessionalType,
	url: URL,
): Promise<ProfessionalDirectoryData> {
	const [all, businesses] = await Promise.all([
		getProfessionals(type),
		getBusinesses(),
	]);
	const activeFilter = url.searchParams.get('specialty');
	const activeCity = url.searchParams.get('city');

	const specialtyCounts = new Map<string, number>();
	for (const p of all) {
		specialtyCounts.set(p.specialty, (specialtyCounts.get(p.specialty) ?? 0) + 1);
	}

	const cityMap = new Map<string, CityGroup>();
	for (const p of all) {
		let g = cityMap.get(p.city);
		if (!g) {
			g = { city: p.city, cityName: p.cityName, count: 0, specialties: [] };
			cityMap.set(p.city, g);
		}
		g.count += 1;
		const s = g.specialties.find((x) => x.name === p.specialty);
		if (s) s.count += 1;
		else g.specialties.push({ name: p.specialty, count: 1 });
	}
	const cityGroups = [...cityMap.values()].sort((a, b) => b.count - a.count);
	for (const g of cityGroups) {
		g.specialties.sort((a, b) => b.count - a.count);
	}

	const institutionBiz: Record<string, string> = {};
	for (const b of businesses) {
		if (!(b.name in institutionBiz)) institutionBiz[b.name] = b.slug;
	}

	const filtered = all.filter(
		(p) =>
			(!activeFilter || p.specialty === activeFilter) &&
			(!activeCity || p.city === activeCity),
	);
	const paged = paginate(filtered, pageFromUrl(url));
	return {
		professionals: paged.items,
		page: paged.page,
		totalPages: paged.totalPages,
		total: paged.total,
		activeFilter,
		activeCity,
		cityGroups,
		specialtyCounts,
		institutionBiz,
	};
}
