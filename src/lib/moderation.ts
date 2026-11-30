// ReviewGuru Pakistan — admin + moderation helpers (Phase 6).
//
// Shared by the /admin pages, the /api/admin/* routes, and the public
// read path (hidden-business filtering). Every function here is
// parameterised SQL via src/lib/db.ts query() — never interpolate.
//
// GRACEFUL DEGRADATION: migrations 004/005/006 have NOT been applied
// yet, and the DB may be unreachable. The read helpers (isBusinessHidden,
// getHiddenBusinessSlugs) return "not hidden" on ANY error, so a
// missing business_status table can never 404 a public page by
// accident. The admin helpers (getAdminStats) THROW on DB errors so
// callers can answer 503 honestly — pages catch and show the
// "admin is being set up" state instead of zeros presented as real.

import { query } from './db';
import { isDbNotReadyError } from './api-helpers';
import type { PublicUser } from './auth';

export type BusinessVisibility = 'visible' | 'hidden';

/** True when the business has a 'hidden' row in business_status. */
export async function isBusinessHidden(businessSlug: string): Promise<boolean> {
	try {
		const res = await query<{ status: string }>(
			'SELECT status FROM business_status WHERE business_slug = $1',
			[businessSlug],
		);
		return res.rows.length > 0 && res.rows[0].status === 'hidden';
	} catch {
		// Table missing / DB down: treat as visible (never hide by accident).
		return false;
	}
}

/**
 * Slugs of every hidden business (empty when the table is missing).
 * List pages filter these out before paginating. The table is tiny
 * (one row per moderated business), so a full read is fine.
 */
export async function getHiddenBusinessSlugs(): Promise<Set<string>> {
	const hidden = new Set<string>();
	try {
		const res = await query<{ business_slug: string }>(
			"SELECT business_slug FROM business_status WHERE status = 'hidden'",
		);
		for (const row of res.rows) hidden.add(row.business_slug);
	} catch {
		// Table missing — nothing is hidden.
	}
	return hidden;
}

export interface AdminStats {
	usersTotal: number;
	usersByRole: Record<string, number>;
	businessesTotal: number;
	businessesHidden: number;
	reviewsTotal: number;
	reviewsByStatus: Record<string, number>;
	openReports: number;
	pendingClaims: number;
	openAppeals: number;
	deleteRequests: number;
	dbBusinesses: number;
	dbReviews: number;
}

/** Dashboard counts, all from real COUNT(*) queries. Throws on DB error. */
export async function getAdminStats(): Promise<AdminStats> {
	const [users, businesses, reviews, reports, claims, appeals, deletes] =
		await Promise.all([
			query<{ role: string; n: string }>(
				'SELECT role, COUNT(*) AS n FROM users GROUP BY role',
			),
			query<{ n: string; h: string }>(
				'SELECT (SELECT COUNT(*) FROM businesses) AS n, (SELECT COUNT(*) FROM business_status WHERE status = \'hidden\') AS h',
			),
			query<{ status: string; n: string }>(
				'SELECT status, COUNT(*) AS n FROM reviews GROUP BY status',
			),
			query<{ n: string }>(
				"SELECT COUNT(*) AS n FROM review_reports WHERE status = 'open'",
			),
			query<{ n: string }>(
				"SELECT COUNT(*) AS n FROM business_claims WHERE status = 'pending'",
			),
			query<{ n: string }>(
				"SELECT COUNT(*) AS n FROM review_appeals WHERE status = 'open'",
			),
			query<{ n: string }>(
				'SELECT COUNT(*) AS n FROM users WHERE deletion_requested_at IS NOT NULL',
			),
		]);
	const usersByRole: Record<string, number> = {};
	let usersTotal = 0;
	for (const row of users.rows) {
		usersByRole[row.role] = Number(row.n);
		usersTotal += Number(row.n);
	}
	const reviewsByStatus: Record<string, number> = {};
	let reviewsTotal = 0;
	for (const row of reviews.rows) {
		reviewsByStatus[row.status] = Number(row.n);
		reviewsTotal += Number(row.n);
	}
	return {
		usersTotal,
		usersByRole,
		businessesTotal: Number(businesses.rows[0]?.n ?? 0),
		businessesHidden: Number(businesses.rows[0]?.h ?? 0),
		reviewsTotal,
		reviewsByStatus,
		openReports: Number(reports.rows[0]?.n ?? 0),
		pendingClaims: Number(claims.rows[0]?.n ?? 0),
		openAppeals: Number(appeals.rows[0]?.n ?? 0),
		deleteRequests: Number(deletes.rows[0]?.n ?? 0),
		dbBusinesses: Number(businesses.rows[0]?.n ?? 0),
		dbReviews: reviewsTotal,
	};
}

export interface AuditEntry {
	id: number;
	actorUserId: string | null;
	actorEmail: string | null;
	actorName: string | null;
	action: string;
	entityType: string | null;
	entityId: string | null;
	details: Record<string, unknown> | null;
	createdAt: string;
}

interface AuditRow {
	id: number;
	actor_user_id: string | null;
	actor_email: string | null;
	actor_name: string | null;
	action: string;
	entity_type: string | null;
	entity_id: string | null;
	details: Record<string, unknown> | string | null;
	created_at: string | Date;
}

function toIso(value: string | Date): string {
	const d = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(d.getTime())) return '';
	return d.toISOString();
}

/**
 * Latest moderation reason recorded for a review (from audit_logs —
 * the admin API writes details.reason on every reject/hide). Returns
 * null when no reason was recorded.
 */
export async function getReviewModerationReason(
	reviewId: number,
): Promise<string | null> {
	try {
		const res = await query<{ details: Record<string, unknown> | string | null }>(
			"SELECT details FROM audit_logs WHERE entity_type = 'review' AND entity_id = $1 AND action IN ('moderation.review_rejected', 'moderation.review_hidden') ORDER BY created_at DESC LIMIT 1",
			[String(reviewId)],
		);
		const details = res.rows[0]?.details;
		if (!details) return null;
		const parsed =
			typeof details === 'string'
				? (JSON.parse(details) as Record<string, unknown>)
				: details;
		const reason = parsed.reason;
		return typeof reason === 'string' && reason.length > 0 ? reason : null;
	} catch {
		return null;
	}
}

/** Recent audit-log entries (latest first). Throws on DB error. */
export async function getRecentAuditLog(
	limit: number,
	actionFilter?: string,
	actorFilter?: string,
): Promise<AuditEntry[]> {
	const params: unknown[] = [];
	let where = '';
	if (actionFilter) {
		params.push(actionFilter + '%');
		where = 'WHERE a.action LIKE $1';
	}
	if (actorFilter) {
		params.push(actorFilter);
		where += where ? ' AND a.actor_user_id = $2' : 'WHERE a.actor_user_id = $1';
	}
	params.push(Math.min(Math.max(limit, 1), 100));
	const sql =
		'SELECT a.id, a.actor_user_id, u.email AS actor_email, u.display_name AS actor_name, a.action, a.entity_type, a.entity_id, a.details, a.created_at FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ' +
		where +
		' ORDER BY a.created_at DESC LIMIT $' +
		String(params.length);
	const res = await query<AuditRow>(sql, params);
	return res.rows.map((row) => ({
		id: row.id,
		actorUserId: row.actor_user_id,
		actorEmail: row.actor_email,
		actorName: row.actor_name,
		action: row.action,
		entityType: row.entity_type,
		entityId: row.entity_id,
		details:
			typeof row.details === 'string'
				? (JSON.parse(row.details) as Record<string, unknown>)
				: row.details,
		createdAt: toIso(row.created_at),
	}));
}

/** True when the error means the admin schema is not there yet. */
export function isAdminNotReadyError(err: unknown): boolean {
	return isDbNotReadyError(err);
}

/** Moderator or admin — the two roles allowed into /admin. */
export function isModeratorOrAdmin(user: PublicUser | null | undefined): boolean {
	return user?.role === 'moderator' || user?.role === 'admin';
}
