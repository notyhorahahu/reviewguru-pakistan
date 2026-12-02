// ReviewGuru Pakistan — image tests (Worker A).
// Run: node scripts/test-images.mjs   (exit 0 = all pass, 1 = any fail)
// Checks:
//   (a) no two businesses share the same coverImage (except same-brand
//       locations sharing the brand's flagship photo — see brandName())
//   (b) no two category covers are the same file
//   (c) every category (taxonomy, 16) has a distinct cover
//   (d) every referenced image file exists and is a valid image
//   (e) the 9 reviewed businesses (>= 3 reviews) each have a distinct photo
//   (f) no two image files share a SHA-256 (exact duplicate)
//   (g) no two image files are visually similar (pHash distance <= 8)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hashImage, hammingDistance, PHASH_SIMILAR_DISTANCE } from './image-hash.mjs';
import {
	ROOT,
	parseTaxonomySlugs,
	parseCategoryCovers,
	loadSeed,
	brandName,
} from './image-audit.mjs';

const REVIEWED_9 = [
	'savour-foods-blue-area-islamabad',
	'kolachi-restaurant-karachi',
	'coocos-den-lahore',
	'phajja-siri-paye-lahore',
	'haveli-restaurant-lahore',
	'spice-bazaar-lahore',
	'monal-restaurant-islamabad',
	'xanders-karachi',
	'saltn-pepper-village-lahore',
];

const results = [];
function check(name, pass, detail = '') {
	results.push({ name, pass, detail });
	console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const seed = loadSeed();
const categories = parseTaxonomySlugs();
const covers = parseCategoryCovers();
const businesses = seed.businesses ?? [];
const withCover = businesses.filter((b) => b.coverImage);

// (a) no two businesses share the same coverImage — except same-brand
// locations sharing the brand's flagship photo (see brandName()).
{
	const seen = new Map(); // coverImage -> { slug, brand }
	const dupes = [];
	const sameBrand = [];
	for (const b of withCover) {
		const prev = seen.get(b.coverImage);
		if (prev) {
			if (brandName(b) === prev.brand && prev.brand) {
				sameBrand.push(`${b.coverImage} (${prev.slug} + ${b.slug}, brand '${prev.brand}')`);
			} else {
				dupes.push(`${b.coverImage} (${prev.slug} + ${b.slug})`);
			}
		} else {
			seen.set(b.coverImage, { slug: b.slug, brand: brandName(b) });
		}
	}
	check('(a) no two businesses share the same coverImage', dupes.length === 0, `${withCover.length} businesses with cover, ${dupes.length} duplicates${dupes.length ? `: ${dupes.join('; ')}` : ''}${sameBrand.length ? `; ${sameBrand.length} same-brand share(s) allowed: ${sameBrand.join('; ')}` : ''}`);
}

// (b) no two category covers are the same file
{
	const vals = Object.values(covers);
	check('(b) no two category covers are the same file', new Set(vals).size === vals.length, `${vals.length} covers, ${new Set(vals).size} distinct files`);
}

// (c) every category has a distinct cover
{
	const missing = categories.filter((c) => !covers[c]);
	check('(c) every category has a distinct cover', missing.length === 0 && new Set(Object.values(covers)).size === categories.length, `${categories.length} categories, ${Object.keys(covers).length} covers${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
}

// (d) every referenced image file exists and is a valid image
{
	const refs = new Set([...Object.values(covers), ...withCover.map((b) => b.coverImage)]);
	const bad = [];
	for (const ref of refs) {
		const abs = join(ROOT, 'public', ref.replace(/^\//, ''));
		if (!existsSync(abs)) {
			bad.push(`${ref} (missing)`);
			continue;
		}
		try {
			const h = await hashImage(abs);
			if (!h.format || !h.width) bad.push(`${ref} (no dimensions)`);
		} catch (e) {
			bad.push(`${ref} (${e.message})`);
		}
	}
	check('(d) every referenced image file exists and is a valid image', bad.length === 0, `${refs.size} referenced files checked${bad.length ? `: ${bad.join('; ')}` : ''}`);
}

// (e) the 9 reviewed businesses each have a distinct photo
{
	const bySlug = new Map(businesses.map((b) => [b.slug, b]));
	const missing = REVIEWED_9.filter((s) => !bySlug.get(s)?.coverImage);
	const photos = REVIEWED_9.map((s) => bySlug.get(s)?.coverImage).filter(Boolean);
	check('(e) the 9 reviewed businesses each have a distinct photo', missing.length === 0 && new Set(photos).size === 9, `${photos.length}/9 with cover, ${new Set(photos).size} distinct${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
}

// (f)+(g) hash-level uniqueness across all files on disk
{
	const { readdirSync } = await import('node:fs');
	const files = [];
	for (const sub of ['categories', 'businesses']) {
		const dir = join(ROOT, 'public/images', sub);
		if (existsSync(dir)) {
			for (const f of readdirSync(dir)) {
				if (/\.(jpe?g|png|webp|avif)$/i.test(f)) files.push(join(dir, f));
			}
		}
	}
	const hashes = [];
	for (const f of files) hashes.push(await hashImage(f));
	const shaDupes = hashes.filter((h, i) => hashes.findIndex((x) => x.sha256 === h.sha256) !== i);
	check('(f) no two image files share a SHA-256', shaDupes.length === 0, `${hashes.length} files hashed, ${shaDupes.length} exact duplicates`);
	let closest = { d: 64, pair: '' };
	for (let i = 0; i < hashes.length; i++) {
		for (let j = i + 1; j < hashes.length; j++) {
			const d = hammingDistance(hashes[i].phash, hashes[j].phash);
			if (d < closest.d) {
				closest = { d, pair: `${hashes[i].file.split('/').slice(-2).join('/')} <> ${hashes[j].file.split('/').slice(-2).join('/')}` };
			}
		}
	}
	check('(g) no two image files are visually similar (pHash <= 8)', closest.d > PHASH_SIMILAR_DISTANCE, `closest pHash pair distance ${closest.d} (${closest.pair})`);
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
