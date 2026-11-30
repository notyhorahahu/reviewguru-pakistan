// ReviewGuru Pakistan — in-memory test database (Phase 9, pg-mem).
//
// This module STANDS IN for src/lib/db.ts in tests only. It is NEVER
// imported by the app: scripts/test-db-hooks.mjs redirects the './db'
// import of src/lib/reviews.ts and moderation.ts to this file,
// so the real DB-backed functions run against an in-memory Postgres
// instead of Neon. NOTHING here touches the network or any live DB.
//
// What pg-mem can and cannot do (verified by probe, 30 Nov 2026):
//  * Migrations 001–007 apply cleanly AFTER two shims:
//    (a) gen_random_uuid(), char_length() and length() are registered
//        as JS functions (pg-mem ships almost no native functions);
//    (b) the plpgsql set_updated_at() function + its BEFORE UPDATE
//        triggers are stripped — pg-mem has no plpgsql. Consequence:
//        `updated_at` is NOT auto-maintained in tests (it stays at the
//        INSERT-time default); no test depends on it. Trigger behaviour
//        on real Postgres is UNTESTED here — that is a recorded gap.
//  * Everything else the journey exercises works: UUID PKs, SERIAL,
//    FKs (incl. ON DELETE CASCADE/SET NULL), UNIQUE + partial unique
//    indexes, CHECKs, JSONB, ON CONFLICT upserts, ANY($n::int[]),
//    parameterised LIMIT, RETURNING, now()/CURRENT_DATE.
//  * Seeded fixture data: 2 businesses (Monal + Butt Karahi) and 1
//    approved google-maps review on Monal, so report/vote/moderate
//    flows have a real target row.

import { newDb, DataType } from 'pg-mem';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const db = newDb();

// (a) Native functions pg-mem does not ship.
db.public.registerFunction({
	name: 'gen_random_uuid',
	args: [],
	returns: DataType.uuid,
	// impure: true is REQUIRED — without it pg-mem memoises the
	// zero-arg function and every INSERT gets the SAME uuid, so the
	// second insert dies on users_pkey. (Found by the journey test.)
	impure: true,
	implementation: () => randomUUID(),
});
db.public.registerFunction({
	name: 'char_length',
	args: [DataType.text],
	returns: DataType.integer,
	implementation: (s) => (s ?? '').length,
});
db.public.registerFunction({
	name: 'length',
	args: [DataType.text],
	returns: DataType.integer,
	implementation: (s) => (s ?? '').length,
});

// (b) Strip plpgsql function + trigger DDL (see header note).
function stripPlpgsql(sql) {
	return sql
		.replace(
			/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$ LANGUAGE plpgsql;/g,
			'-- [pg-mem shim] plpgsql set_updated_at() skipped — no plpgsql in pg-mem',
		)
		.replace(
			/DROP TRIGGER IF EXISTS[^;]+;/g,
			'-- [pg-mem shim] trigger drop skipped',
		)
		.replace(
			/CREATE TRIGGER[\s\S]*?EXECUTE FUNCTION set_updated_at\(\);/g,
			'-- [pg-mem shim] trigger skipped — updated_at is not auto-maintained in tests',
		);
}

for (const f of [
	'001-init.sql',
	'002-indexes.sql',
	'003-images.sql',
	'004-auth.sql',
	'005-reviews-auth.sql',
	'006-admin.sql',
	'007-anonymous.sql',
]) {
	const sql = stripPlpgsql(readFileSync(join(ROOT, 'db', 'migrations', f), 'utf8'));
	await db.public.none(sql);
}

// --- fixture data -----------------------------------------------------------
const { Pool } = db.adapters.createPg();
const pool = new Pool();

await pool.query(
	`INSERT INTO businesses
	 (slug, name, category, subcategory, city, city_name, address, phone, website,
	  description, cover_image, price_range, added_date, source)
	 VALUES
	 ('monal-restaurant-islamabad', 'Monal Restaurant', 'restaurants', NULL,
	  'islamabad', 'Islamabad', 'Pir Sohawa Road, Islamabad', '+92 51 111 000 000',
	  'https://themonal.com/', 'Rooftop restaurant with a view over Islamabad.',
	  NULL, 'PKR 2,000+', '2026-11-01', 'test-fixture'),
	 ('butt-karahi-lahore', 'Butt Karahi', 'restaurants', NULL,
	  'lahore', 'Lahore', 'Lakshmi Chowk, Lahore', NULL, NULL,
	  'Famous desi karahi spot in Lahore.',
	  NULL, 'PKR 1,000+', '2026-11-02', 'test-fixture')`,
);

await pool.query(
	`INSERT INTO reviews
	 (business_slug, reviewer_name, rating, title, body, source, created_at, helpful_count, status)
	 VALUES ('monal-restaurant-islamabad', 'Seed Reviewer', 5, 'Great food',
	  'The view at sunset is unreal and the food lives up to it. Worth the drive up the hill.',
	  'google-maps', '2026-11-01', 3, 'approved')`,
);

/** pg-compatible query() — the exact surface src/lib/db.ts exposes. */
export async function query(text, params) {
	return pool.query(text, params);
}

/** getPool() shim — returns the pg-mem pool (tests never need a real Pool). */
export function getPool() {
	return pool;
}

/** stripSslMode() shim — the stub needs no TLS; returns the input unchanged. */
export function stripSslMode(connectionString) {
	return connectionString;
}
