// ReviewGuru Pakistan — Bayesian-weighted ranking.
// Same method as ReviewGuru.lk: a business's rank is not its raw average
// rating, it is its average pulled toward the global mean, with the pull
// weakening as the business collects more reviews. A single 5-star review
// must never outrank a business with dozens of solid reviews.
//
// Formula:  bayesian = (v / (v + m)) * R + (m / (v + m)) * C
//   R = the business's average rating
//   v = its review count
//   m = MIN_REVIEWS (3) — the minimum reviews for a best-of list
//   C = the global mean rating across ALL businesses in the dataset
//
// Worked example (verified by calculation, C = 4.2, m = 3):
//   1-review 5.0★ : (1/4)*5.0 + (3/4)*4.2 = 1.25 + 3.15 = 4.40
//   30-review 4.5★: (30/33)*4.5 + (3/33)*4.2 = 4.09 + 0.38 = 4.47
//   30-review 4.0★: (30/33)*4.0 + (3/33)*4.2 = 3.64 + 0.38 = 4.02
// The 30-review 4.5★ business (4.47) beats the 1-review 5★ (4.40),
// because the lone 5★ is pulled hard toward the mean while the
// well-reviewed business mostly keeps its own rating.
//
// Note the 1-review 5★ (4.40) still beats a 30-review 4.0★ (4.02) —
// that is correct, its rating genuinely is higher. What keeps the
// single-review 5★ off the ranked lists is NOT the Bayesian weight
// alone: it is the min-3 rule. rankBusinesses() enforces
// reviewCount >= MIN_REVIEWS, so a business with 1 or 2 reviews is
// excluded from every best-of / top-rated list entirely, whatever its
// Bayesian score. The weight and the rule work together.

import type { BusinessWithReviews } from './types';

/** Minimum reviews for a business to appear on a ranked (best-of) list. */
export const MIN_REVIEWS = 3;

/**
 * Bayesian-weighted score for one business.
 * @param avgRating R — the business's plain average rating (0 when no reviews)
 * @param reviewCount v — how many reviews the business has
 * @param globalMean C — the global mean rating across all businesses
 * @param m — the prior weight; defaults to MIN_REVIEWS
 */
export function bayesianScore(
	avgRating: number,
	reviewCount: number,
	globalMean: number,
	m: number = MIN_REVIEWS,
): number {
	if (reviewCount <= 0) return globalMean;
	return (
		(reviewCount / (reviewCount + m)) * avgRating +
		(m / (reviewCount + m)) * globalMean
	);
}

/**
 * Rank a list of businesses for a best-of / top-rated page.
 * Only businesses with at least MIN_REVIEWS reviews are included;
 * the rest are dropped, not just demoted. The survivors are sorted
 * by Bayesian score, highest first. Each returned business carries
 * its freshly computed bayesianScore (recomputed from its
 * averageRating / reviewCount against the supplied global mean, so
 * the ranking never depends on a stale stored score).
 */
export function rankBusinesses(
	list: BusinessWithReviews[],
	globalMean: number,
): BusinessWithReviews[] {
	return list
		.filter((b) => b.reviewCount >= MIN_REVIEWS)
		.map((b) => ({
			...b,
			bayesianScore: bayesianScore(b.averageRating, b.reviewCount, globalMean),
		}))
		.sort((a, b) => b.bayesianScore - a.bayesianScore);
}
