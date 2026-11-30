// ReviewGuru Pakistan — data-access layer.
// DB-first with SILENT fallback to the local seed file
// (src/data/seed.json) when the DB is unreachable, DATABASE_URL is
// unset, or the DB returns 0 businesses — so the site works before
// the DB is wired. Nothing in this module ever throws to a page:
// every public function catches its own failures and returns an
// empty result (empty array / null / zero stats) instead.
//
// The seed file is read from disk with fs (not a static JSON import)
// on purpose: src/data/seed.json does not exist yet while the
// seed-research agent is still working, and a static import of a
// missing file would fail the build. A missing seed file simply
// means empty arrays until it lands.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from './db';
import { bayesianScore, rankBusinesses } from './ranking';
import type {
	Business,
	BusinessWithReviews,
	Professional,
	ProfessionalType,
	Review,
	SeedData,
} from './types';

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
	return {
		businessSlug: row.business_slug,
		reviewerName: row.reviewer_name,
		rating: Number(row.rating),
		title: row.title,
		body: row.body,
		subRatings: row.sub_ratings ?? null,
		source: row.source,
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
// Sources: DB first, seed file second, empty third
// ---------------------------------------------------------------------------

/** Read the DB. Returns null on any failure, or when it holds no businesses. */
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
		if (businessesRes.rows.length === 0) return null;
		return {
			businesses: businessesRes.rows.map(rowToBusiness),
			reviews: reviewsRes.rows.map(rowToReview),
			professionals: professionalsRes.rows.map(rowToProfessional),
		};
	} catch {
		// DB unreachable, DATABASE_URL unset, tables not migrated yet —
		// silent fallback to the seed file. Never throw to a page.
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
		} catch {
			// File missing or unreadable — try the next candidate.
		}
	}
	return empty;
}

/** The whole dataset, from the DB when available, else the seed file. */
async function loadData(): Promise<SeedData> {
	const fromDb = await loadFromDb();
	return fromDb ?? loadSeedFromDisk();
}

// ---------------------------------------------------------------------------
// Aggregates
// ---------------------------------------------------------------------------

/** Global mean rating across ALL reviews in the dataset (0 when none). */
export function globalMeanRating(reviews: Review[]): number {
	if (reviews.length === 0) return 0;
	const sum = reviews.reduce((total, r) => total + r.rating, 0);
	return sum / reviews.length;
}

function emptyStarCounts(): Record<1 | 2 | 3 | 4 | 5, number> {
	return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
}

/** Attach a business's reviews + computed aggregates. */
export function attachReviews(
	business: Business,
	allReviews: Review[],
	globalMean: number,
): BusinessWithReviews {
	const reviews = allReviews.filter((r) => r.businessSlug === business.slug);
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
	try {
		const data = await loadData();
		const business = data.businesses.find((b) => b.slug === slug);
		if (!business) return null;
		return attachReviews(business, data.reviews, globalMeanRating(data.reviews));
	} catch {
		return null;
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
	try {
		const data = await loadData();
		return data.reviews.filter((r) => r.businessSlug === businessSlug);
	} catch {
		return [];
	}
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

export async function searchBusinesses(queryText: string): Promise<Business[]> {
	try {
		const q = queryText.trim().toLowerCase();
		if (!q) return [];
		const data = await loadData();
		return data.businesses.filter((b) =>
			[b.name, b.category, b.city, b.cityName, b.subcategory ?? '']
				.join(' ')
				.toLowerCase()
				.includes(q),
		);
	} catch {
		return [];
	}
}

/**
 * Bayesian-ranked best-of list for one category in one city.
 * Min 3 reviews enforced (see ranking.ts). Returns at most `limit`.
 */
export async function getBestOf(
	categorySlug: string,
	citySlug: string,
	limit: number = 15,
): Promise<BusinessWithReviews[]> {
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

/** Most recently added businesses, newest first. */
export async function getNewlyAdded(
	limit: number = 10,
): Promise<BusinessWithReviews[]> {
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

/**
 * Bayesian-ranked top businesses across all categories in one city.
 * Min 3 reviews enforced (see ranking.ts). Returns at most `limit`.
 */
export async function getTopRated(
	citySlug: string,
	limit: number = 10,
): Promise<BusinessWithReviews[]> {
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
