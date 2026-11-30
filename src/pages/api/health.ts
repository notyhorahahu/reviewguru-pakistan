// ReviewGuru Pakistan — health endpoint (Phase 5, SEC-03 / SEC-09).
//
// GET /api/health — no auth, no sensitive data. Lets operators (and the
// daily-check script) tell live DB data from stale seed data at a glance:
//   { status: 'ok' | 'degraded', db: 'ok' | 'fallback',
//     businesses: <count>, reviews: <count>, timestamp }
// `db: 'fallback'` means the DB probe failed and the counts below come
// from the seed file — the site is up but degraded. Counts are public
// totals already shown on the homepage; nothing sensitive is exposed.
// The middleware rate limiter exempts this route so monitoring never
// gets a 429 (see src/middleware.ts).

import type { APIRoute } from 'astro';
import { query } from '../../lib/db';
import { getStats, isDbDegraded } from '../../lib/content';
import { logWarn } from '../../lib/logger';

export const prerender = false;

export const GET: APIRoute = async () => {
	let db: 'ok' | 'fallback' = 'ok';
	let businesses = 0;
	let reviews = 0;
	try {
		const [bizRes, revRes] = await Promise.all([
			query<{ n: string }>('SELECT COUNT(*) AS n FROM businesses'),
			query<{ n: string }>('SELECT COUNT(*) AS n FROM reviews'),
		]);
		businesses = Number(bizRes.rows[0]?.n ?? 0);
		reviews = Number(revRes.rows[0]?.n ?? 0);
		if (businesses === 0) {
			db = 'fallback';
		}
	} catch (err) {
		db = 'fallback';
		logWarn('health_check: DB probe failed, reporting seed counts', {
			route: 'api.health',
		}, err);
		const stats = await getStats();
		businesses = stats.totalBusinesses;
		reviews = stats.totalReviews;
	}
	const degraded = db === 'fallback' || isDbDegraded();
	return new Response(
		JSON.stringify({
			status: degraded ? 'degraded' : 'ok',
			db,
			businesses,
			reviews,
			timestamp: new Date().toISOString(),
		}),
		{
			status: 200,
			headers: {
				'content-type': 'application/json',
				// Health must never be cached by the CDN (SEC-04 cache
				// headers in middleware exclude /api/* for this reason).
				'cache-control': 'no-store',
			},
		},
	);
};
