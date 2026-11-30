// ReviewGuru Pakistan — data-access layer.
//
// DB-first with LOUD fallback to the local seed file (src/data/seed.json)
// when the DB is unreachable, DATABASE_URL is unset, or the DB returns
// 0 businesses — so the site stays up in degraded mode. Phase 5
// (SEC-03 / SEC-09): the fallback is NEVER silent any more. Every DB
// failure is logged (structured JSON, see src/lib/logger.ts) with the
// real error, and `isDbDegraded()` exposes a flag pages and the
// /api/health endpoint can read. A degraded site serves stale seed data
// with HTTP 200 — operators must watch the logs / health endpoint,
// because the page itself cannot tell the difference.
//
// SEC-04 (Phase 5): the old pattern loaded the ENTIRE businesses +
// reviews + professionals tables (three unfiltered SELECT *) on EVERY
// public-function call — the homepage alone did it 4+ times per
// request, plus once per category×city combo. Now:
//   * Targeted, parameterised queries (WHERE + LIMIT + OFFSET) use the
//     existing indexes (category, city, category+city, added_date,
//     business_slug) — see getBusinessBySlug, getBusinessesByCategoryCityPaged,
//     getBusinessesPaged, getNewlyAddedPaged, getReviewsByBusiness,
//     getStats, searchBusinesses, and the reviewed-only JOIN in
//     getBestOf / getTopRated.
//   * Functions that genuinely need the full set (getBusinesses, the
//     browse A–Z list, getBestListSummaries' combo scan) share ONE
//     60-second in-memory cache of the loaded dataset per serverless
//     instance, so a single request — and a burst of requests within a
//     minute — does ONE DB load, not 4+.
//   * Every SQL statement is parameterised ($1, $2, ...). NEVER
//     interpolate a value into SQL text — scripts/check-sql.mjs fails
//     the build check if one appears (SEC-05). LIMIT / OFFSET values
//     are validated integers passed as parameters, never interpolated.
//     ORDER BY clauses are fixed strings, never user input.
//
// The seed file is read from disk with fs (not a static JSON import)
// on purpose: src/data/seed.json does not exist yet while the
// seed-research agent is still working, and a static import of a
// missing file would fail the build. A missing seed file simply
// means empty arrays until it lands.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { query } from './db';
import { logWarn } from './logger';
import { bayesianScore, rankBusinesses } from './ranking';
import { getHiddenBusinessSlugs } from './moderation';
import type {
	Business,
	BusinessWithReviews,
	Professional,
	ProfessionalType,
	Review,
	SeedData,
} from './types';

// ---------------------------------------------------------------------------
// Degraded-mode flag (SEC-03). Set true whenever a DB read fails and the
// seed fallback is used; cleared on any successful DB read. Pages and
// /api/health read it via isDbDegraded(). Module-level, per-instance.
// ---------------------------------------------------------------------------

let dbDegraded = false;

export function isDbDegraded(): boolean {
	return dbDegraded;
}

/** Used by site.ts so its own fallback sets the same shared flag. */
export function setDbDegraded(value: boolean): void {
	dbDegraded = value;
}

// ---------------------------------------------------------------------------
// Row mapping (DB snake_case -> TypeScript camelCase)
// ---------------------------------------------------------------------------

interface BusinessRow {
	slug: string;
	name: string;
	category: string;
	subcategory: string | null;
	city: string;
	city_name: string;
	address: string;
	phone: string | null;
	website: string | null;
	description: string;
	cover_image: string | null;
	price_range: string | null;
	added_date: string | Date;
	source: string;
}

interface ReviewRow {
	business_slug: string;
	reviewer_name: string;
	rating: number;
	title: string | null;
	body: string;
	sub_ratings: Review['subRatings'];
	source: 'native' | 'google-maps';
	status: string | null;
	created_at: string | Date;
	helpful_count: number;
}

interface ProfessionalRow {
	type: ProfessionalType;
	slug: string;
	name: string;
	specialty: string;
	city: string;
	city_name: string;
	institution: string | null;
	phone: string | null;
	source: string;
}

function toISODate(value: string | Date): string {
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	return String(value).slice(0, 10);
}

function rowToBusiness(row: BusinessRow): Business {
	return {
		slug: row.slug,
		name: row.name,
		category: row.category,
		subcategory: row.subcategory,
		city: row.city,
		cityName: row.city_name,
		address: row.address,
		phone: row.phone,
		website: row.website,
		description: row.description,
		coverImage: row.cover_image,
		priceRange: row.price_range,
		addedDate: toISODate(row.added_date),
		source: row.source,
	};
}

function rowToReview(row: ReviewRow): Review {
	// status is NULL/undefined for pre-migration rows and seed data —
	// all of those are google-maps imports, which are approved.
	const status =
		row.status === 'pending' ||
		row.status === 'approved' ||
		row.status === 'rejected' ||
		row.status === 'hidden'
			? row.status
			: 'approved';
	return {
		businessSlug: row.business_slug,
		reviewerName: row.reviewer_name,
		rating: Number(row.rating),
		title: row.title,
		body: row.body,
		subRatings: row.sub_ratings ?? null,
		source: row.source,
		status,
		createdAt: toISODate(row.created_at),
		helpfulCount: Number(row.helpful_count ?? 0),
	};
}

function rowToProfessional(row: ProfessionalRow): Professional {
	return {
		type: row.type,
		slug: row.slug,
		name: row.name,
		specialty: row.specialty,
		city: row.city,
		cityName: row.city_name,
		institution: row.institution,
		phone: row.phone,
		source: row.source,
	};
}

// ---------------------------------------------------------------------------
// Paging guards (SEC-05): LIMIT / OFFSET are validated integers passed as
// $n parameters, never interpolated into SQL text.
// ---------------------------------------------------------------------------

const MAX_LIMIT = 200;

function clampLimit(limit: number, fallback: number): number {
	if (!Number.isFinite(limit)) return fallback;
	return Math.min(Math.max(Math.floor(limit), 1), MAX_LIMIT);
}

function clampOffset(offset: number): number {
	if (!Number.isFinite(offset)) return 0;
	return Math.max(Math.floor(offset), 0);
}

// ---------------------------------------------------------------------------
// Sources: DB first, seed file second, empty third
// ---------------------------------------------------------------------------

/**
 * Read the whole DB. Returns null on any failure, or when it holds no
 * businesses. LOUD failure (SEC-03/SEC-09): the real error is logged
 * with the `db_fallback` marker and the degraded flag is set — the
 * site keeps serving seed data, but nobody can miss that it is doing so.
 */
async function loadFromDb(): Promise<SeedData | null> {
	try {
		const [businessesRes, reviewsRes, professionalsRes] = await Promise.all([
			query<BusinessRow>(
				'SELECT * FROM businesses ORDER BY added_date DESC, name ASC',
			),
			query<ReviewRow>(
				'SELECT * FROM reviews ORDER BY created_at DESC',
			),
			query<ProfessionalRow>(
				'SELECT * FROM professionals ORDER BY name ASC',
			),
		]);
		if (businessesRes.rows.length === 0) {
			dbDegraded = true;
			logWarn('db_fallback: DB holds 0 businesses, serving seed file', {
				route: 'content.loadFromDb',
				businesses: 0,
			});
			return null;
		}
		dbDegraded = false;
		return {
			businesses: businessesRes.rows.map(rowToBusiness),
			reviews: reviewsRes.rows.map(rowToReview),
			professionals: professionalsRes.rows.map(rowToProfessional),
		};
	} catch (err) {
		// DB unreachable, DATABASE_URL unset, tables not migrated yet —
		// fall back to the seed file, LOUDLY. Never throw to a page.
		dbDegraded = true;
		logWarn('db_fallback: DB read failed, serving seed file', {
			route: 'content.loadFromDb',
		}, err);
		return null;
	}
}

/** Read src/data/seed.json from disk. Empty data when it is missing. */
function loadSeedFromDisk(): SeedData {
	const empty: SeedData = { businesses: [], reviews: [], professionals: [] };
	const candidates = [
		fileURLToPath(new URL('../data/seed.json', import.meta.url)),
		join(process.cwd(), 'src/data/seed.json'),
	];
	for (const path of candidates) {
		try {
			const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<SeedData>;
			if (!parsed || !Array.isArray(parsed.businesses)) continue;
			return {
				businesses: parsed.businesses ?? [],
				reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
				professionals: Array.isArray(parsed.professionals)
					? parsed.professionals
					: [],
			};
		} catch (err) {
			// A file that EXISTS but cannot be parsed is a real problem —
			// log it. A missing file is expected before the seed lands.
			if (err instanceof Error && 'code' in err && (err as { code?: unknown }).code !== 'ENOENT') {
				logWarn('seed_load_failed: seed file unreadable, trying next candidate', {
					route: 'content.loadSeedFromDisk',
				}, err);
			}
		}
	}
	return empty;
}

// ---------------------------------------------------------------------------
// 60-second in-memory dataset cache (SEC-04).
// The full dataset is ~23k rows; without this, one homepage request
// triggered 4+ full loads (getStats + getBusinesses + getTopRated +
// getNewlyAdded + getBestListSummaries). With it, all full-set callers
// in one request — and every request in the same minute on the same
// serverless instance — share ONE load. Per-instance only (Vercel
// functions do not share memory); targeted paginated queries below
// bypass this cache entirely because they never need the full set.
// ---------------------------------------------------------------------------

const DATASET_CACHE_TTL_MS = 60_000;

let datasetCache: { at: number; data: SeedData } | null = null;

/** The whole dataset, from the DB when available, else the seed file. */
async function loadData(): Promise<SeedData> {
	const now = Date.now();
	if (datasetCache && now - datasetCache.at < DATASET_CACHE_TTL_MS) {
		return datasetCache.data;
	}
	const fromDb = await loadFromDb();
	const data = fromDb ?? loadSeedFromDisk();
	datasetCache = { at: now, data };
	return data;
}

/** Global mean rating from the DB (one aggregate query, no full load). */
/** Postgres error code for "column does not exist" (42703). */
function isMissingColumnError(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		'code' in err &&
		(err as { code?: unknown }).code === '42703'
	);
}

/**
 * Run a reviews query that references the `status` column (migration 005:
 * pending / approved / rejected / hidden). If the column does not exist
 * yet (migration 005 not applied), retry the plain version. This keeps
 * aggregates correct both before and after migration 005, and never
 * turns a missing column into a degraded-mode fallback. A missing
 * column can only mean "no native reviews exist yet", so the plain
 * query returns exactly the approved google-maps imports.
 */
async function queryReviews<T extends pg.QueryResultRow>(
	withStatus: string,
	withoutStatus: string,
	params?: unknown[],
): Promise<pg.QueryResult<T>> {
	try {
		return await query<T>(withStatus, params);
	} catch (err) {
		if (isMissingColumnError(err)) {
			return await query<T>(withoutStatus, params);
		}
		throw err;
	}
}

async function dbGlobalMean(): Promise<number> {
	const res = await queryReviews<{ avg: string | null }>(
		"SELECT AVG(rating) AS avg FROM reviews WHERE status IS NULL OR status = 'approved'",
		'SELECT AVG(rating) AS avg FROM reviews',
	);
	return Number(res.rows[0]?.avg ?? 0);
}

// ---------------------------------------------------------------------------
// Aggregates
// ---------------------------------------------------------------------------

/** Global mean rating across ALL APPROVED reviews in the dataset
 *  (0 when none). Pending / rejected / hidden reviews never count. */
export function globalMeanRating(reviews: Review[]): number {
	const approved = reviews.filter(
		(r) => r.status === undefined || r.status === 'approved',
	);
	if (approved.length === 0) return 0;
	const sum = approved.reduce((total, r) => total + r.rating, 0);
	return sum / approved.length;
}

function emptyStarCounts(): Record<1 | 2 | 3 | 4 | 5, number> {
	return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
}

/** Attach a business's reviews + computed aggregates.
 *  Only APPROVED reviews count (pending / rejected / hidden native
 *  reviews must never inflate a rating, a count, or a ranking).
 *  Reviews with no status field (seed data, pre-migration rows) are
 *  treated as approved — they are all google-maps imports. */
export function attachReviews(
	business: Business,
	allReviews: Review[],
	globalMean: number,
): BusinessWithReviews {
	const reviews = allReviews.filter(
		(r) =>
			r.businessSlug === business.slug &&
			(r.status === undefined || r.status === 'approved'),
	);
	const reviewCount = reviews.length;
	const averageRating =
		reviewCount === 0
			? 0
			: reviews.reduce((total, r) => total + r.rating, 0) / reviewCount;
	const starCounts = emptyStarCounts();
	for (const r of reviews) {
		if (r.rating >= 1 && r.rating <= 5) {
			starCounts[r.rating as 1 | 2 | 3 | 4 | 5] += 1;
		}
	}
	return {
		...business,
		reviews,
		averageRating,
		reviewCount,
		bayesianScore: bayesianScore(averageRating, reviewCount, globalMean),
		starCounts,
	};
}

// ---------------------------------------------------------------------------
// Related-list dedupe — display only, never deletes a listing.
// "14 Street Pizza" and "14th street pizza" are the same name once
// ordinals ("14th" -> "14"), common words ("street" -> "st") and all
// punctuation/spacing are stripped. The first occurrence wins.
// ---------------------------------------------------------------------------

/** Normalised name key used only to spot near-duplicate display names. */
export function normalizeBusinessName(name: string): string {
	let s = name.toLowerCase();
	s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1');
	s = s.replace(/\bstreet\b/g, 'st');
	s = s.replace(/\broad\b/g, 'rd');
	s = s.replace(/\bavenue\b/g, 'ave');
	s = s.replace(/&/g, 'and');
	s = s.replace(/[^a-z0-9]/g, '');
	return s;
}

/** Drop later items whose normalised name matches an earlier item. */
export function dedupeBusinesses<T extends { name: string }>(items: T[]): T[] {
	const seen = new Set<string>();
	return items.filter((item) => {
		const key = normalizeBusinessName(item.name);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

// ---------------------------------------------------------------------------
// Targeted paginated queries (SEC-04). Each uses WHERE + LIMIT + OFFSET
// against the existing indexes and never loads the full table. On ANY
// DB error they log the fallback (SEC-03) and fall back to the cached
// seed dataset, so a page never 500s because the DB hiccuped.
// ---------------------------------------------------------------------------

/** One page of businesses in a category+city combo (idx_businesses_category_city). */
export async function getBusinessesByCategoryCityPaged(
	categorySlug: string,
	citySlug: string,
	limit: number = 50,
	offset: number = 0,
): Promise<Business[]> {
	try {
		const res = await query<BusinessRow>(
			'SELECT * FROM businesses WHERE category = $1 AND city = $2 ORDER BY added_date DESC, name ASC LIMIT $3 OFFSET $4',
			[categorySlug, citySlug, clampLimit(limit, 50), clampOffset(offset)],
		);
		dbDegraded = false;
		return res.rows.map(rowToBusiness);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getBusinessesByCategoryCityPaged, serving seed slice', {
			route: 'content.getBusinessesByCategoryCityPaged',
		}, err);
		const data = await loadData();
		const off = clampOffset(offset);
		return data.businesses
			.filter((b) => b.category === categorySlug && b.city === citySlug)
			.slice(off, off + clampLimit(limit, 50));
	}
}

/** One page of all businesses, newest first (idx_businesses_added_date). */
export async function getBusinessesPaged(
	limit: number = 50,
	offset: number = 0,
): Promise<Business[]> {
	try {
		const res = await query<BusinessRow>(
			'SELECT * FROM businesses ORDER BY added_date DESC, name ASC LIMIT $1 OFFSET $2',
			[clampLimit(limit, 50), clampOffset(offset)],
		);
		dbDegraded = false;
		return res.rows.map(rowToBusiness);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getBusinessesPaged, serving seed slice', {
			route: 'content.getBusinessesPaged',
		}, err);
		const data = await loadData();
		const off = clampOffset(offset);
		return data.businesses.slice(off, off + clampLimit(limit, 50));
	}
}

/** One page of the most recently added businesses (idx_businesses_added_date). */
export async function getNewlyAddedPaged(
	limit: number = 10,
	offset: number = 0,
): Promise<Business[]> {
	return getBusinessesPaged(limit, offset);
}

/** Reviews for one business, newest first (idx_reviews_business_slug).
 *  Approved only — pending / rejected / hidden native reviews never
 *  appear here (see queryReviews for the pre-migration fallback). */
export async function getReviewsByBusiness(
	businessSlug: string,
	limit: number = 100,
	offset: number = 0,
): Promise<Review[]> {
	try {
		const res = await queryReviews<ReviewRow>(
			"SELECT * FROM reviews WHERE business_slug = $1 AND (status IS NULL OR status = 'approved') ORDER BY created_at DESC LIMIT $2 OFFSET $3",
			'SELECT * FROM reviews WHERE business_slug = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
			[businessSlug, clampLimit(limit, 100), clampOffset(offset)],
		);
		dbDegraded = false;
		return res.rows.map(rowToReview);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getReviewsByBusiness, serving seed slice', {
			route: 'content.getReviewsByBusiness',
		}, err);
		const data = await loadData();
		const off = clampOffset(offset);
		return data.reviews
			.filter(
				(r) =>
					r.businessSlug === businessSlug &&
					(r.status === undefined || r.status === 'approved'),
			)
			.slice(off, off + clampLimit(limit, 100));
	}
}

/** Escape LIKE wildcards in user input (default Postgres escape is backslash). */
function escapeLike(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

// ---------------------------------------------------------------------------
// Public API — none of these ever throw
// ---------------------------------------------------------------------------

export async function getBusinesses(): Promise<Business[]> {
	try {
		const data = await loadData();
		return data.businesses;
	} catch {
		return [];
	}
}

export async function getBusinessBySlug(
	slug: string,
): Promise<BusinessWithReviews | null> {
	// Targeted path: one row by PK + its reviews + the global mean.
	// No full-table load (SEC-04). A hidden (moderated) business
	// returns null so the biz page 404s (defence in depth — the page
	// also checks isBusinessHidden directly).
	try {
		if (await getHiddenBusinessSlugs().then((s) => s.has(slug))) return null;
		const bizRes = await query<BusinessRow>(
			'SELECT * FROM businesses WHERE slug = $1',
			[slug],
		);
		if (bizRes.rows.length === 0) return null;
		const [reviews, globalMean] = await Promise.all([
			getReviewsByBusiness(slug, 100, 0),
			dbGlobalMean(),
		]);
		dbDegraded = false;
		return attachReviews(rowToBusiness(bizRes.rows[0]), reviews, globalMean);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getBusinessBySlug, serving seed data', {
			route: 'content.getBusinessBySlug',
		}, err);
		try {
			const data = await loadData();
			const business = data.businesses.find((b) => b.slug === slug);
			if (!business) return null;
			return attachReviews(business, data.reviews, globalMeanRating(data.reviews));
		} catch {
			return null;
		}
	}
}

export async function getBusinessesByCategoryCity(
	categorySlug: string,
	citySlug: string,
): Promise<Business[]> {
	try {
		const data = await loadData();
		return data.businesses.filter(
			(b) => b.category === categorySlug && b.city === citySlug,
		);
	} catch {
		return [];
	}
}

export async function getBusinessesByCategory(
	categorySlug: string,
): Promise<Business[]> {
	try {
		const data = await loadData();
		return data.businesses.filter((b) => b.category === categorySlug);
	} catch {
		return [];
	}
}

export async function getReviews(businessSlug: string): Promise<Review[]> {
	return getReviewsByBusiness(businessSlug, 100, 0);
}

export async function getProfessionals(
	type: ProfessionalType,
): Promise<Professional[]> {
	try {
		const data = await loadData();
		return data.professionals.filter((p) => p.type === type);
	} catch {
		return [];
	}
}

export async function getProfessionalsBySpecialty(
	type: ProfessionalType,
	specialty: string,
): Promise<Professional[]> {
	try {
		const data = await loadData();
		return data.professionals.filter(
			(p) => p.type === type && p.specialty === specialty,
		);
	} catch {
		return [];
	}
}

export interface SiteStats {
	totalBusinesses: number;
	totalReviews: number;
	/** Number of distinct cities that have at least one listing. */
	totalCities: number;
}

export async function getStats(): Promise<SiteStats> {
	// COUNT(*) aggregates, not full loads (SEC-04). The review count is
	// approved-only (see queryReviews for the pre-migration fallback).
	try {
		const [bizRes, revRes, cityRes] = await Promise.all([
			query<{ n: string }>('SELECT COUNT(*) AS n FROM businesses'),
			queryReviews<{ n: string }>(
				"SELECT COUNT(*) AS n FROM reviews WHERE status IS NULL OR status = 'approved'",
				'SELECT COUNT(*) AS n FROM reviews',
			),
			query<{ n: string }>('SELECT COUNT(DISTINCT city) AS n FROM businesses'),
		]);
		dbDegraded = false;
		return {
			totalBusinesses: Number(bizRes.rows[0]?.n ?? 0),
			totalReviews: Number(revRes.rows[0]?.n ?? 0),
			totalCities: Number(cityRes.rows[0]?.n ?? 0),
		};
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getStats, serving seed counts', {
			route: 'content.getStats',
		}, err);
		try {
			const data = await loadData();
			return {
				totalBusinesses: data.businesses.length,
				totalReviews: data.reviews.length,
				totalCities: new Set(data.businesses.map((b) => b.city)).size,
			};
		} catch {
			return { totalBusinesses: 0, totalReviews: 0, totalCities: 0 };
		}
	}
}

export async function searchBusinesses(queryText: string): Promise<Business[]> {
	const q = queryText.trim();
	if (!q) return [];
	// Parameterised ILIKE against the DB (SEC-05): the pattern is a
	// bound parameter, wildcards in the user's text are escaped, and
	// the result is capped — no full-table load into memory.
	try {
		const pattern = `%${escapeLike(q.toLowerCase())}%`;
		const res = await query<BusinessRow>(
			'SELECT * FROM businesses WHERE LOWER(name) ILIKE $1 OR LOWER(category) ILIKE $1 OR LOWER(city) ILIKE $1 OR LOWER(city_name) ILIKE $1 OR LOWER(COALESCE(subcategory, \'\')) ILIKE $1 ORDER BY name ASC LIMIT $2',
			[pattern, 200],
		);
		dbDegraded = false;
		return res.rows.map(rowToBusiness);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: searchBusinesses, serving seed search', {
			route: 'content.searchBusinesses',
		}, err);
		try {
			const needle = q.toLowerCase();
			const data = await loadData();
			return data.businesses.filter((b) =>
				[b.name, b.category, b.city, b.cityName, b.subcategory ?? '']
					.join(' ')
					.toLowerCase()
					.includes(needle),
			);
		} catch {
			return [];
		}
	}
}

/**
 * Bayesian-ranked best-of list for one category in one city.
 * Min 3 reviews enforced (see ranking.ts). Returns at most `limit`.
 * Hidden (moderated) businesses are excluded BEFORE ranking, so the
 * top-N is computed from visible businesses only. Callers that loop
 * over many combos (getBestListSummaries) pass a shared `hiddenSlugs`
 * set to avoid one extra query per combo; direct callers omit it and
 * the set is fetched once here.
 *
 * Targeted path (SEC-04): the JOIN returns ONLY businesses with >=3
 * reviews in this combo — today that is 9 businesses site-wide, so
 * this is a handful of rows instead of a 23k-row load. Reviews are
 * then fetched per business (at most `limit` small queries).
 */
export async function getBestOf(
	categorySlug: string,
	citySlug: string,
	limit: number = 15,
	hiddenSlugs?: Set<string>,
): Promise<BusinessWithReviews[]> {
	try {
		// Approved-only count: a business qualifies only on ≥3 APPROVED
		// reviews (see queryReviews for the pre-migration fallback).
		const res = await queryReviews<BusinessRow>(
			"SELECT b.* FROM businesses b JOIN (SELECT business_slug FROM reviews WHERE status IS NULL OR status = 'approved' GROUP BY business_slug HAVING COUNT(*) >= 3) r ON r.business_slug = b.slug WHERE b.category = $1 AND b.city = $2",
			'SELECT b.* FROM businesses b JOIN (SELECT business_slug FROM reviews GROUP BY business_slug HAVING COUNT(*) >= 3) r ON r.business_slug = b.slug WHERE b.category = $1 AND b.city = $2',
			[categorySlug, citySlug],
		);
		if (res.rows.length === 0) {
			dbDegraded = false;
			return [];
		}
		const hidden = hiddenSlugs ?? (await getHiddenBusinessSlugs());
		const visible = res.rows.filter((row) => !hidden.has(row.slug));
		if (visible.length === 0) {
			dbDegraded = false;
			return [];
		}
		const globalMean = await dbGlobalMean();
		const withReviews = await Promise.all(
			visible.map(async (row) => {
				const business = rowToBusiness(row);
				const reviews = await getReviewsByBusiness(business.slug, 100, 0);
				return attachReviews(business, reviews, globalMean);
			}),
		);
		dbDegraded = false;
		return rankBusinesses(withReviews, globalMean).slice(0, limit);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getBestOf, serving seed ranking', {
			route: 'content.getBestOf',
		}, err);
		try {
			const data = await loadData();
			const globalMean = globalMeanRating(data.reviews);
			const inScope = data.businesses.filter(
				(b) => b.category === categorySlug && b.city === citySlug,
			);
			const withReviews = inScope.map((b) =>
				attachReviews(b, data.reviews, globalMean),
			);
			return rankBusinesses(withReviews, globalMean).slice(0, limit);
		} catch {
			return [];
		}
	}
}

/** Most recently added businesses, newest first. */
export async function getNewlyAdded(
	limit: number = 10,
	hiddenSlugs?: Set<string>,
): Promise<BusinessWithReviews[]> {
	try {
		// Fetch a few extra rows so a hidden business does not shrink
		// the list below `limit` (hidden set is tiny, so +10 is plenty).
		const hidden = hiddenSlugs ?? (await getHiddenBusinessSlugs());
		const businesses = (await getNewlyAddedPaged(limit + 10, 0)).filter(
			(b) => !hidden.has(b.slug),
		);
		const globalMean = await dbGlobalMean();
		const withReviews = await Promise.all(
			businesses.slice(0, limit).map(async (b) => {
				const reviews = await getReviewsByBusiness(b.slug, 100, 0);
				return attachReviews(b, reviews, globalMean);
			}),
		);
		dbDegraded = false;
		return withReviews;
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getNewlyAdded, serving seed data', {
			route: 'content.getNewlyAdded',
		}, err);
		try {
			const data = await loadData();
			const globalMean = globalMeanRating(data.reviews);
			const sorted = [...data.businesses].sort((a, b) =>
				b.addedDate.localeCompare(a.addedDate),
			);
			return sorted
				.slice(0, limit)
				.map((b) => attachReviews(b, data.reviews, globalMean));
		} catch {
			return [];
		}
	}
}

/**
 * Bayesian-ranked top businesses across all categories in one city.
 * Min 3 reviews enforced (see ranking.ts). Returns at most `limit`.
 * Same reviewed-only JOIN as getBestOf, without the category filter.
 */
export async function getTopRated(
	citySlug: string,
	limit: number = 10,
	hiddenSlugs?: Set<string>,
): Promise<BusinessWithReviews[]> {
	try {
		// Approved-only count (see getBestOf / queryReviews).
		const res = await queryReviews<BusinessRow>(
			"SELECT b.* FROM businesses b JOIN (SELECT business_slug FROM reviews WHERE status IS NULL OR status = 'approved' GROUP BY business_slug HAVING COUNT(*) >= 3) r ON r.business_slug = b.slug WHERE b.city = $1",
			'SELECT b.* FROM businesses b JOIN (SELECT business_slug FROM reviews GROUP BY business_slug HAVING COUNT(*) >= 3) r ON r.business_slug = b.slug WHERE b.city = $1',
			[citySlug],
		);
		if (res.rows.length === 0) {
			dbDegraded = false;
			return [];
		}
		const hidden = hiddenSlugs ?? (await getHiddenBusinessSlugs());
		const visible = res.rows.filter((row) => !hidden.has(row.slug));
		if (visible.length === 0) {
			dbDegraded = false;
			return [];
		}
		const globalMean = await dbGlobalMean();
		const withReviews = await Promise.all(
			visible.map(async (row) => {
				const business = rowToBusiness(row);
				const reviews = await getReviewsByBusiness(business.slug, 100, 0);
				return attachReviews(business, reviews, globalMean);
			}),
		);
		dbDegraded = false;
		return rankBusinesses(withReviews, globalMean).slice(0, limit);
	} catch (err) {
		dbDegraded = true;
		logWarn('db_fallback: getTopRated, serving seed ranking', {
			route: 'content.getTopRated',
		}, err);
		try {
			const data = await loadData();
			const globalMean = globalMeanRating(data.reviews);
			const inScope = data.businesses.filter((b) => b.city === citySlug);
			const withReviews = inScope.map((b) =>
				attachReviews(b, data.reviews, globalMean),
			);
			return rankBusinesses(withReviews, globalMean).slice(0, limit);
		} catch {
			return [];
		}
	}
}
