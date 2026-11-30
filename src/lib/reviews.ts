// ReviewGuru Pakistan — review / claim reads for public pages.
//
// Server-side reads shared by the biz page: approved native reviews,
// verified-owner badge, and per-review ids for voting/reporting.
// There are no user accounts on this site (same-to-same with
// ReviewGuru.lk — login/register/admin were removed 30 Nov 2026),
// so there are no "my reviews / my votes / my claims" reads here.
//
// GRACEFUL DEGRADATION: the DB may be unreachable and migrations
// 005/007 may not be applied yet. Every function here returns an
// empty result instead of throwing — pages must never crash because
// a table is missing. Write paths (the API routes) are stricter:
// they answer 503.
//
// NEVER show a review as verified unless BOTH are true: the review's
// author email is verified (Google-verified at post time, or a
// legacy verified account) AND the review status is approved. NEVER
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
	reviewer_email_verified?: boolean | null;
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
		verified:
			row.status === 'approved' &&
			(row.email_verified_at !== null || row.reviewer_email_verified === true),
	};
}

const NATIVE_REVIEW_COLUMNS = `
	r.id, r.business_slug, r.reviewer_name, r.rating, r.title, r.body,
	r.created_at, r.helpful_count, r.status,
	u.email_verified_at
`;

const NATIVE_REVIEW_COLUMNS_007 = `
	r.id, r.business_slug, r.reviewer_name, r.rating, r.title, r.body,
	r.created_at, r.helpful_count, r.status, r.reviewer_email_verified,
	u.email_verified_at
`;

/**
 * Approved native reviews for a business, newest first. These are the
 * ONLY native reviews that may ever render on a public page. Returns
 * [] when the DB/tables are not ready (migration 005 not applied yet
 * means no native review can exist anyway). Prefers the migration-007
 * `reviewer_email_verified` column when it exists, so Google-posted
 * reviews keep their Verified badge; falls back to the legacy
 * users-join check when it does not.
 */
export async function getApprovedNativeReviews(
	businessSlug: string,
): Promise<NativeReview[]> {
	const where = `FROM reviews r
			 LEFT JOIN users u ON u.id = r.user_id
			 WHERE r.business_slug = $1 AND r.source = 'native' AND r.status = 'approved'
			 ORDER BY r.created_at DESC`;
	try {
		const res = await query<NativeReviewRow>(
			`SELECT ${NATIVE_REVIEW_COLUMNS_007} ${where}`,
			[businessSlug],
		);
		return res.rows.map(mapNativeRow);
	} catch (err) {
		if (!isDbNotReadyError(err)) return [];
		// Column missing (007 not applied) — retry without it.
		if ((err as { code?: unknown }).code !== '42703') return [];
		try {
			const res = await query<NativeReviewRow>(
				`SELECT ${NATIVE_REVIEW_COLUMNS} ${where}`,
				[businessSlug],
			);
			return res.rows.map(mapNativeRow);
		} catch {
			return [];
		}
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
