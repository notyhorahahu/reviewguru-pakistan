// ReviewGuru Pakistan — seed the Neon DB from src/data/seed.json over HTTPS.
// Same data + idempotency as scripts/seed-db.mjs, but uses the Neon
// serverless driver (@neondatabase/serverless) instead of `pg`, because
// direct Postgres TCP (port 5432) is BLOCKED from this sandbox while
// HTTPS (port 443) to Neon works. Run from the project root:
//   DATABASE_URL='<pooled connection string>' node scripts/seed-db-http.mjs
// Requires the 001-init.sql + 002-indexes.sql migrations already applied.
// Never prints secrets. Idempotent: re-running upserts and never duplicates.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const seedPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'seed.json');

function fail(message) {
	console.error(`seed-db-http: ${message}`);
	process.exit(1);
}

if (!existsSync(seedPath)) fail('src/data/seed.json does not exist yet.');
const connectionString = process.env.DATABASE_URL;
if (!connectionString) fail('DATABASE_URL is not set.');

let seed;
try {
	seed = JSON.parse(readFileSync(seedPath, 'utf-8'));
} catch (err) {
	fail(`could not parse src/data/seed.json: ${err.message}`);
}

const businesses = Array.isArray(seed.businesses) ? seed.businesses : [];
const reviews = Array.isArray(seed.reviews) ? seed.reviews : [];
const professionals = Array.isArray(seed.professionals) ? seed.professionals : [];
const sql = neon(connectionString);

// Batch size for bulk inserts (keeps each HTTPS query small).
const BATCH = 500;

async function insertBusinesses() {
	let inserted = 0;
	for (let i = 0; i < businesses.length; i += BATCH) {
		const batch = businesses.slice(i, i + BATCH);
		const cols = 14;
		const placeholders = batch
			.map((_, r) => `(${Array.from({ length: cols }, (_, c) => `$${r * cols + c + 1}`).join(', ')})`)
			.join(', ');
		const params = batch.flatMap((b) => [
			b.slug, b.name, b.category, b.subcategory ?? null, b.city, b.cityName,
			b.address, b.phone ?? null, b.website ?? null, b.description ?? '',
			b.coverImage ?? null, b.priceRange ?? null, b.addedDate ?? '2026-11-30',
			b.source ?? '',
		]);
		await sql.query(
			`INSERT INTO businesses
				(slug, name, category, subcategory, city, city_name, address, phone, website, description, cover_image, price_range, added_date, source)
			VALUES ${placeholders}
			ON CONFLICT (slug) DO NOTHING`,
			params,
		);
		inserted += batch.length;
		if (inserted % 5000 === 0 || inserted === businesses.length) {
			console.log(`businesses: ${inserted}/${businesses.length}`);
		}
	}
	return inserted;
}

async function insertReviews() {
	let inserted = 0;
	for (let i = 0; i < reviews.length; i += BATCH) {
		const batch = reviews.slice(i, i + BATCH);
		const cols = 9;
		const placeholders = batch
			.map((_, r) => `(${Array.from({ length: cols }, (_, c) => `$${r * cols + c + 1}`).join(', ')})`)
			.join(', ');
		const params = batch.flatMap((r) => [
			r.businessSlug, r.reviewerName, r.rating, r.title ?? null, r.body,
			r.subRatings ? JSON.stringify(r.subRatings) : null, r.source ?? 'google-maps',
			r.createdAt ?? '2026-11-15', r.helpfulCount ?? 0,
		]);
		await sql.query(
			`INSERT INTO reviews
				(business_slug, reviewer_name, rating, title, body, sub_ratings, source, created_at, helpful_count)
			VALUES ${placeholders}
			ON CONFLICT (business_slug, reviewer_name, created_at) DO NOTHING`,
			params,
		);
		inserted += batch.length;
	}
	console.log(`reviews: ${inserted}/${reviews.length}`);
	return inserted;
}

async function insertProfessionals() {
	let inserted = 0;
	for (let i = 0; i < professionals.length; i += BATCH) {
		const batch = professionals.slice(i, i + BATCH);
		const cols = 9;
		const placeholders = batch
			.map((_, r) => `(${Array.from({ length: cols }, (_, c) => `$${r * cols + c + 1}`).join(', ')})`)
			.join(', ');
		const params = batch.flatMap((p) => [
			p.slug, p.type, p.name, p.specialty, p.city, p.cityName,
			p.institution ?? null, p.phone ?? null, p.source ?? '',
		]);
		await sql.query(
			`INSERT INTO professionals
				(slug, type, name, specialty, city, city_name, institution, phone, source)
			VALUES ${placeholders}
			ON CONFLICT (slug) DO NOTHING`,
			params,
		);
		inserted += batch.length;
	}
	console.log(`professionals: ${inserted}/${professionals.length}`);
	return inserted;
}

const b = await insertBusinesses();
const r = await insertReviews();
const p = await insertProfessionals();
const counts = await sql`SELECT
	(SELECT count(*) FROM businesses) AS businesses,
	(SELECT count(*) FROM reviews) AS reviews,
	(SELECT count(*) FROM professionals) AS professionals`;
console.log('DB counts now:', JSON.stringify(counts[0]));
console.log(`seed-db-http: done. attempted businesses=${b} reviews=${r} professionals=${p}`);
