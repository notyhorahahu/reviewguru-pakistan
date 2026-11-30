// ReviewGuru Pakistan — hidden-business helpers.
//
// The public read path filters businesses hidden by moderation
// (business_status table, migration 006). There is NO admin panel
// on this site (same-to-same with ReviewGuru.lk — login/register/
// admin were removed 30 Nov 2026); hiding is a moderation record
// applied via the data pipeline / DB, not a web UI. Nothing is ever
// deleted from business_status by the app.
//
// GRACEFUL DEGRADATION: the table may be missing and the DB may be
// unreachable. The helpers return "not hidden" on ANY error, so a
// missing table can never 404 a public page by accident.

import { query } from './db';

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
