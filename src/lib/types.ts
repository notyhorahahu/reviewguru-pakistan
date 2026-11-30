// ReviewGuru Pakistan — shared types.
// Every subagent working on this build uses these types as the contract.
// Seed data lives in src/data/seed.json; the DB mirrors it (see
// db/migrations/001-init.sql). No other shapes are used anywhere.

export interface Business {
	/** URL slug, unique, e.g. "monal-restaurant-islamabad". */
	slug: string;
	name: string;
	/** Category slug from CATEGORIES in src/data/taxonomy.ts. */
	category: string;
	/** Subcategory name (exact string from the taxonomy), or null. */
	subcategory: string | null;
	/** City slug from CITIES in src/data/taxonomy.ts. */
	city: string;
	/** Display city name, e.g. "Islamabad". */
	cityName: string;
	/** Real street address as published publicly. Never invented. */
	address: string;
	/** +92 format if published, else null. Never invented. */
	phone: string | null;
	/** Official website URL if one exists, else null. */
	website: string | null;
	/** Honest factual description from public info (1–3 sentences). */
	description: string;
	/** Local cover image path, e.g. "/images/businesses/{slug}.jpg", or null
	 *  (the page then uses a category-coloured placeholder). */
	coverImage: string | null;
	/** Published price range, e.g. "PKR 1,000–2,500", only if published. */
	priceRange: string | null;
	/** Date the listing was added, YYYY-MM-DD. */
	addedDate: string;
	/** Public source where the listing was verified (URL). */
	source: string;
}

export interface Review {
	businessSlug: string;
	/** First name + last initial, e.g. "Ayesha K." */
	reviewerName: string;
	/** 1–5. */
	rating: number;
	title: string | null;
	/** Rewritten for clarity, preserving the original rating, sentiment
	 *  and named entities. Never invented. */
	body: string;
	/** Only the sub-ratings actually given, each 1–5. */
	subRatings: {
		service?: number;
		value?: number;
		ambiance?: number;
		food?: number;
	} | null;
	/** "native" = written on this platform; "google-maps" = imported from
	 *  Google Maps and rewritten, source tagged on the page. */
	source: 'native' | 'google-maps';
	/** Moderation status (migration 005). Undefined = approved (seed data
	 *  and pre-migration rows have no status column — all are google-maps
	 *  imports, which migration 005 backfills to 'approved'). Pending /
	 *  rejected / hidden reviews must NEVER count toward aggregates. */
	status?: 'pending' | 'approved' | 'rejected' | 'hidden';
	/** Date the review was written, YYYY-MM-DD. */
	createdAt: string;
	helpfulCount: number;
}

export type ProfessionalType = 'doctor' | 'lawyer' | 'tutor';

export interface Professional {
	type: ProfessionalType;
	slug: string;
	name: string;
	/** Specialty / practice area / subject, e.g. "Cardiologist". */
	specialty: string;
	city: string;
	cityName: string;
	/** Hospital / firm / institute where they practice, if published. */
	institution: string | null;
	phone: string | null;
	source: string;
}

export interface SeedData {
	businesses: Business[];
	reviews: Review[];
	professionals: Professional[];
}

/** A business with its reviews attached + computed aggregates. */
export interface BusinessWithReviews extends Business {
	reviews: Review[];
	/** Plain arithmetic mean of the reviews, 0 when there are none. */
	averageRating: number;
	reviewCount: number;
	/** Bayesian-weighted score (see src/lib/ranking.ts). */
	bayesianScore: number;
	/** Star breakdown counts, index 1–5. */
	starCounts: Record<1 | 2 | 3 | 4 | 5, number>;
}
