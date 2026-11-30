// ReviewGuru Pakistan — seed the DB from src/data/seed.json.
// Idempotent: re-running it upserts (businesses + professionals on slug,
// reviews on the (business_slug, reviewer_name, created_at) key) and
// never duplicates a row.
//
// Usage (from the project root):
//   DATABASE_URL=postgres://... node scripts/seed-db.mjs
//
// Requires DATABASE_URL in the environment and the 001-init.sql
// migration already applied. Never prints secrets.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const seedPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'src',
	'data',
	'seed.json',
);

function fail(message) {
	console.error(`seed-db: ${message}`);
	process.exit(1);
}

if (!existsSync(seedPath)) {
	fail(
		'src/data/seed.json does not exist yet — the seed research is still in progress. Nothing was written to the DB.',
	);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	fail(
		'DATABASE_URL is not set. Export it first, e.g. DATABASE_URL=postgres://... node scripts/seed-db.mjs',
	);
}

let seed;
try {
	seed = JSON.parse(readFileSync(seedPath, 'utf-8'));
} catch (err) {
	fail(`could not parse src/data/seed.json: ${err.message}`);
}

const businesses = Array.isArray(seed.businesses) ? seed.businesses : [];
const reviews = Array.isArray(seed.reviews) ? seed.reviews : [];
const professionals = Array.isArray(seed.professionals)
	? seed.professionals
	: [];

const pool = new pg.Pool({
	connectionString,
	ssl:
		connectionString.includes('localhost') ||
		connectionString.includes('127.0.0.1')
			? false
			: { rejectUnauthorized: false },
});

try {
	await pool.query('BEGIN');

	for (const b of businesses) {
		await pool.query(
			`INSERT INTO businesses
				(slug, name, category, subcategory, city, city_name, address, phone,
				 website, description, cover_image, price_range, added_date, source)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
			 ON CONFLICT (slug) DO UPDATE SET
				name = EXCLUDED.name,
				category = EXCLUDED.category,
				subcategory = EXCLUDED.subcategory,
				city = EXCLUDED.city,
				city_name = EXCLUDED.city_name,
				address = EXCLUDED.address,
				phone = EXCLUDED.phone,
				website = EXCLUDED.website,
				description = EXCLUDED.description,
				cover_image = EXCLUDED.cover_image,
				price_range = EXCLUDED.price_range,
				added_date = EXCLUDED.added_date,
				source = EXCLUDED.source`,
			[
				b.slug,
				b.name,
				b.category,
				b.subcategory ?? null,
				b.city,
				b.cityName,
				b.address,
				b.phone ?? null,
				b.website ?? null,
				b.description,
				b.coverImage ?? null,
				b.priceRange ?? null,
				b.addedDate,
				b.source,
			],
		);
	}

	for (const r of reviews) {
		await pool.query(
			`INSERT INTO reviews
				(business_slug, reviewer_name, rating, title, body, sub_ratings,
				 source, created_at, helpful_count)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
			 ON CONFLICT (business_slug, reviewer_name, created_at) DO UPDATE SET
				rating = EXCLUDED.rating,
				title = EXCLUDED.title,
				body = EXCLUDED.body,
				sub_ratings = EXCLUDED.sub_ratings,
				source = EXCLUDED.source,
				helpful_count = EXCLUDED.helpful_count`,
			[
				r.businessSlug,
				r.reviewerName,
				r.rating,
				r.title ?? null,
				r.body,
				r.subRatings ? JSON.stringify(r.subRatings) : null,
				r.source,
				r.createdAt,
				r.helpfulCount ?? 0,
			],
		);
	}

	for (const p of professionals) {
		await pool.query(
			`INSERT INTO professionals
				(slug, type, name, specialty, city, city_name, institution, phone, source)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
			 ON CONFLICT (slug) DO UPDATE SET
				type = EXCLUDED.type,
				name = EXCLUDED.name,
				specialty = EXCLUDED.specialty,
				city = EXCLUDED.city,
				city_name = EXCLUDED.city_name,
				institution = EXCLUDED.institution,
				phone = EXCLUDED.phone,
				source = EXCLUDED.source`,
			[
				p.slug,
				p.type,
				p.name,
				p.specialty,
				p.city,
				p.cityName,
				p.institution ?? null,
				p.phone ?? null,
				p.source,
			],
		);
	}

	await pool.query('COMMIT');
	console.log(
		`seed-db: done — ${businesses.length} businesses, ${reviews.length} reviews, ${professionals.length} professionals upserted.`,
	);
} catch (err) {
	await pool.query('ROLLBACK').catch(() => {});
	console.error(`seed-db: failed — ${err.message}`);
	process.exit(1);
} finally {
	await pool.end();
}
