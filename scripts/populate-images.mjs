// Populate business_images (migration 003) from the 21 cover photos on disk.
// One row per business with a coverImage. source_type is 'licensed-photo'
// (representative stock photo, NOT a photo of the business itself).
// Idempotent: ON CONFLICT (business_slug) DO UPDATE refreshes the hash.
// Run: DATABASE_URL='...' node scripts/populate-images.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { hashImage } from './image-hash.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(readFileSync(join(ROOT, 'src/data/seed.json'), 'utf-8'));
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	console.error('populate-images: DATABASE_URL is not set.');
	process.exit(1);
}
const sql = neon(connectionString);
const withCover = seed.businesses.filter((b) => b.coverImage);
let done = 0;
for (const b of withCover) {
	const rel = b.coverImage.replace(/^\//, '');
	const file = join(ROOT, 'public', rel);
	const h = await hashImage(file);
	const alt = `${b.name} — representative photo`;
	await sql.query(
		`INSERT INTO business_images
			(business_slug, source_url, source_type, sha256, phash, alt_text, moderation_status)
		VALUES ($1, $2, 'licensed-photo', $3, $4, $5, 'approved')
		ON CONFLICT (business_slug) DO UPDATE
			SET sha256 = EXCLUDED.sha256, phash = EXCLUDED.phash,
				source_url = EXCLUDED.source_url, alt_text = EXCLUDED.alt_text`,
		[b.slug, b.coverImage, h.sha256, h.phash, alt],
	);
	done++;
}
const count = await sql`SELECT count(*) AS n FROM business_images`;
console.log(`populate-images: ${done} rows upserted; business_images now has ${count[0].n} rows.`);
