// ReviewGuru Pakistan — review / vote / report / claim reads (Phase 4).
//
// Server-side reads shared by the biz page (approved native reviews,
// verified-owner badge, per-review ids for voting/reporting) and the
// account page (my reviews, my votes, my claims).
//
// GRACEFUL DEGRADATION: migration 005 has NOT been applied yet, and
// the DB may be unreachable. Every function here returns an empty
// result (or `unavailable: true` where the caller must say so) instead
// of throwing — pages must never crash because the auth tables are
// missing. Write paths (the API routes) are stricter: they answer 503.
//
// NEVER show a review as verified unless BOTH are true: the review's
// author email is verified AND the review status is approved. NEVER
// show a business "Verified owner" badge unless a claim is approved.

import { query } from './db';
import { isDbNotReadyError } from './api-helpers';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'hidden';

export interface NativeReview {
	id: number;
	businessSlug: string;
	reviewerName: string;
	rating: number;
	title: string | null;
	body: string;
	createdAt: string;
	helpfulCount: number;
	status: ReviewStatus;
	/** True only when author email verified AND status approved. */
	verified: boolean;
	authorUserId: string | null;
}

interface NativeReviewRow {
	id: number;
	business_slug: string;
	reviewer_name: string;
	rating: number;
	title: string | null;
	body: string;
	created_at: string | Date;
	helpful_count: number;
	status: string;
	email_verified_at: Date | null;
	user_id: string | null;
}

function toIso(value: string | Date): string {
	const d = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
	return d.toISOString().slice(0, 10);
}

function mapNativeRow(row: NativeReviewRow): NativeReview {
	return {
		id: row.id,
		businessSlug: row.business_slug,
		reviewerName: row.reviewer_name,
		rating: row.rating,
		title: row.title,
		body: row.body,
		createdAt: toIso(row.created_at),
		helpfulCount: row.helpful_count,
		status: row.status as ReviewStatus,
		verified: row.status === 'approved' && row.email_verified_at !== null,
		authorUserId: row.user_id,
	};
}

const NATIVE_REVIEW_COLUMNS = `
	r.id, r.business_slug, r.reviewer_name, r.rating, r.title, r.body,
	r.created_at, r.helpful_count, r.status, r.user_id,
	u.email_verified_at
`;

/**
 * Approved native reviews for a business, newest first. These are the
 * ONLY native reviews that may ever render on a public page. Returns
 * [] when the DB/tables are not ready (migration 005 not applied yet
 * means no native review can exist anyway).
 */
export async function getApprovedNativeReviews(
	businessSlug: string,
): Promise<NativeReview[]> {
	try {
		const res = await query<NativeReviewRow>(
			`SELECT ${NATIVE_REVIEW_COLUMNS}
			 FROM reviews r
			 LEFT JOIN users u ON u.id = r.user_id
			 WHERE r.business_slug = $1 AND r.source = 'native' AND r.status = 'approved'
			 ORDER BY r.created_at DESC`,
			[businessSlug],
		);
		return res.rows.map(mapNativeRow);
	} catch {
		return [];
	}
}

/**
 * DB ids + approval state for every review of a business, keyed by
 * reviewer name + date (the seed/import path never exposes ids, so the
 * biz page joins on the UNIQUE (business_slug, reviewer_name,
 * created_at) key). Used to wire Helpful/Report buttons to real ids
 * and to hide native reviews that are not approved yet.
 * Returns { ids, approvedNativeIds } — both empty when not ready.
 */
export async function getReviewIdMap(businessSlug: string): Promise<{
	ids: Map<string, number>;
	approvedNativeIds: Set<number>;
}> {
	const empty = { ids: new Map<string, number>(), approvedNativeIds: new Set<number>() };
	try {
		const res = await query<{
			id: number;
			reviewer_name: string;
			created_at: string | Date;
			source: string;
			status: string;
		}>(
			`SELECT id, reviewer_name, created_at, source, status
			 FROM reviews WHERE business_slug = $1`,
			[businessSlug],
		);
		for (const row of res.rows) {
			const key = `${row.reviewer_name}|${toIso(row.created_at)}`;
			empty.ids.set(key, row.id);
			if (row.source === 'native' && row.status === 'approved') {
				empty.approvedNativeIds.add(row.id);
			}
		}
		return empty;
	} catch (err) {
		// Migration 005 not applied: no status column. Fall back to
		// ids only (native rows cannot exist yet, so nothing native
		// is treated as approved).
		if (isDbNotReadyError(err)) {
			try {
				const res = await query<{
					id: number;
					reviewer_name: string;
					created_at: string | Date;
				}>(
					`SELECT id, reviewer_name, created_at FROM reviews WHERE business_slug = $1`,
					[businessSlug],
				);
				for (const row of res.rows) {
					empty.ids.set(`${row.reviewer_name}|${toIso(row.created_at)}`, row.id);
				}
			} catch {
				// DB unreachable — no ids at all.
			}
		}
		return empty;
	}
}

/** True when an APPROVED claim exists for this business slug. */
export async function hasApprovedClaim(businessSlug: string): Promise<boolean> {
	try {
		const res = await query<{ id: string }>(
			`SELECT id FROM business_claims
			 WHERE business_slug = $1 AND status = 'approved' LIMIT 1`,
			[businessSlug],
		);
		return res.rows.length > 0;
	} catch {
		return false;
	}
}

/** The current user's vote (1 / -1) per review id, for the given ids. */
export async function getUserVotesForReviews(
	userId: string,
	reviewIds: number[],
): Promise<Map<number, number>> {
	const votes = new Map<number, number>();
	if (reviewIds.length === 0) return votes;
	try {
		const res = await query<{ review_id: number; vote: number }>(
			`SELECT review_id, vote FROM review_votes
			 WHERE user_id = $1 AND review_id = ANY($2::int[])`,
			[userId, reviewIds],
		);
		for (const row of res.rows) votes.set(row.review_id, row.vote);
	} catch {
		// Votes table not ready — no votes.
	}
	return votes;
}

// ---------------------------------------------------------------------------
// Account page reads
// ---------------------------------------------------------------------------

export interface MyReview extends NativeReview {
	// Same shape as NativeReview; status is shown on /account.
}

export interface MyVote {
	reviewId: number;
	vote: number;
	businessSlug: string;
	businessName: string;
	reviewTitle: string | null;
	createdAt: string;
}

export interface MyClaim {
	id: string;
	businessSlug: string;
	businessName: string;
	status: 'pending' | 'approved' | 'rejected';
	verificationNote: string | null;
	createdAt: string;
}

/**
 * The user's own reviews (every status — pending ones are visible ONLY
 * here, never publicly). Returns { reviews, unavailable }: unavailable
 * is true when migration 005 has not been applied yet, so the page can
 * say so honestly instead of showing an empty list.
 */
export async function getMyReviews(userId: string): Promise<{
	reviews: MyReview[];
	unavailable: boolean;
}> {
	try {
		const res = await query<NativeReviewRow>(
			`SELECT ${NATIVE_REVIEW_COLUMNS}
			 FROM reviews r
			 LEFT JOIN users u ON u.id = r.user_id
			 WHERE r.user_id = $1
			 ORDER BY r.created_at DESC`,
			[userId],
		);
		return { reviews: res.rows.map(mapNativeRow), unavailable: false };
	} catch {
		return { reviews: [], unavailable: true };
	}
}

export async function getMyVotes(userId: string): Promise<{
	votes: MyVote[];
	unavailable: boolean;
}> {
	try {
		const res = await query<{
			review_id: number;
			vote: number;
			business_slug: string;
			business_name: string;
			review_title: string | null;
			vote_created: string | Date;
		}>(
			`SELECT v.review_id, v.vote, r.business_slug,
			        b.name AS business_name, r.title AS review_title,
			        v.created_at AS vote_created
			 FROM review_votes v
			 JOIN reviews r ON r.id = v.review_id
			 JOIN businesses b ON b.slug = r.business_slug
			 WHERE v.user_id = $1
			 ORDER BY v.created_at DESC
			 LIMIT 50`,
			[userId],
		);
		return {
			votes: res.rows.map((row) => ({
				reviewId: row.review_id,
				vote: row.vote,
				businessSlug: row.business_slug,
				businessName: row.business_name,
				reviewTitle: row.review_title,
				createdAt: toIso(row.vote_created),
			})),
			unavailable: false,
		};
	} catch {
		return { votes: [], unavailable: true };
	}
}

export async function getMyClaims(userId: string): Promise<{
	claims: MyClaim[];
	unavailable: boolean;
}> {
	try {
		const res = await query<{
			id: string;
			business_slug: string;
			business_name: string;
			status: string;
			verification_note: string | null;
			created_at: string | Date;
		}>(
			`SELECT c.id, c.business_slug, b.name AS business_name, c.status,
			        c.verification_note, c.created_at
			 FROM business_claims c
			 JOIN businesses b ON b.slug = c.business_slug
			 WHERE c.user_id = $1
			 ORDER BY c.created_at DESC`,
			[userId],
		);
		return {
			claims: res.rows.map((row) => ({
				id: row.id,
				businessSlug: row.business_slug,
				businessName: row.business_name,
				status: row.status as MyClaim['status'],
				verificationNote: row.verification_note,
				createdAt: toIso(row.created_at),
			})),
			unavailable: false,
		};
	} catch {
		return { claims: [], unavailable: true };
	}
}
