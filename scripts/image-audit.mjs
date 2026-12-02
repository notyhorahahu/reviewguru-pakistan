// ReviewGuru Pakistan — image audit (Worker A).
// Scans src/data/seed.json + public/images/ and checks:
//   1. every taxonomy category has a distinct cover in CATEGORY_COVERS
//      (src/lib/site.ts) and the file exists and is a valid image;
//   2. every business coverImage in the seed exists and is a valid image;
//   3. no two businesses share a coverImage (except same-brand locations
//      sharing the brand's flagship photo — see brandName()), and no
//      business coverImage is a category-cover file;
//   4. no two image files share a SHA-256 (exact duplicate);
//   5. no two image files are visually similar (pHash Hamming <= 8;
//      9-12 is a warning for human review);
//   6. every image file has a source record in docs/image-manifest.json,
//      and every manifest record's declared category matches the
//      assignment (business category / category slug);
//   7. no orphan files under public/images/.
//
// Writes docs/image-audit-report.md. Exit 0 = clean (warnings allowed),
// exit 1 = any error. Run: node scripts/image-audit.mjs
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashImage, hammingDistance, PHASH_SIMILAR_DISTANCE, PHASH_REVIEW_DISTANCE } from './image-hash.mjs';

export const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SEED_PATH = join(ROOT, 'src/data/seed.json');
const TAXONOMY_PATH = join(ROOT, 'src/data/taxonomy.ts');
const SITE_PATH = join(ROOT, 'src/lib/site.ts');
const MANIFEST_PATH = join(ROOT, 'docs/image-manifest.json');
const REPORT_PATH = join(ROOT, 'docs/image-audit-report.md');
const IMAGES_DIR = join(ROOT, 'public/images');

/** Category slugs from src/data/taxonomy.ts (CATEGORIES block only). */
export function parseTaxonomySlugs() {
	const text = readFileSync(TAXONOMY_PATH, 'utf-8');
	const block = text.slice(
		text.indexOf('export const CATEGORIES'),
		text.indexOf('export function categoryBySlug'),
	);
	return [...block.matchAll(/slug:\s*'([^']+)'/g)].map((m) => m[1]);
}

/** CATEGORY_COVERS map parsed from src/lib/site.ts (no TS import needed). */
export function parseCategoryCovers() {
	const text = readFileSync(SITE_PATH, 'utf-8');
	const block = text.slice(
		text.indexOf('export const CATEGORY_COVERS'),
		text.indexOf('};', text.indexOf('export const CATEGORY_COVERS')),
	);
	const out = {};
	for (const m of block.matchAll(/['"]?([\w-]+)['"]?\s*:\s*'([^']+)'/g)) {
		out[m[1]] = m[2];
	}
	return out;
}

export function loadSeed() {
	return JSON.parse(readFileSync(SEED_PATH, 'utf-8'));
}

export function loadManifest() {
	if (!existsSync(MANIFEST_PATH)) return { images: [] };
	return JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'));
}

// Generic business-type words + stopwords dropped when normalizing a
// brand name. A shared cover photo is allowed ONLY when every business
// sharing it has the same normalized brand (same-brand locations, e.g.
// the three Monal listings). Different brands sharing a cover is still
// an error — there is no blanket exception.
const GENERIC_BRAND_WORDS = new Set([
	'restaurant', 'restaurants', 'resturant', 'cafe', 'cafes', 'coffee',
	'hotel', 'hotels', 'motel', 'motels', 'bakery', 'bakeries', 'bakers',
	'pizza', 'pizzas', 'burger', 'burgers', 'foods', 'food', 'kitchen',
	'kitchens', 'grill', 'grills', 'bbq', 'barbecue', 'barbeque',
	'sweets', 'sweet', 'mart', 'store', 'stores', 'shop', 'shops',
	'boutique', 'salon', 'salons', 'spa', 'clinic', 'clinics',
	'hospital', 'hospitals', 'school', 'schools', 'college', 'colleges',
	'academy', 'academies', 'gym', 'fitness', 'centre', 'center',
	'lounge', 'lounges', 'diner', 'diners', 'eatery', 'eateries',
	'house', 'palace', 'inn', 'inns', 'resort', 'resorts', 'villa', 'villas',
	'fast', 'point', 'place', 'corner', 'the', 'a', 'an', 'and', 'of',
	'for', 'in', 'at', 'by', 'with',
]);

/**
 * Normalized brand name of a business, for the same-brand cover exception.
 * Lowercases the name, drops punctuation, generic business-type words,
 * stopwords and single letters, and joins what remains. Falls back to the
 * full normalized name when only generic words remain (so e.g. a business
 * literally called "Sweet Palace" keeps its own distinct brand).
 * Two businesses are the same brand when brandName() is equal and non-empty.
 */
export function brandName(b) {
	const raw = String(b?.name ?? b?.slug ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
	if (!raw) return '';
	const words = raw.split(/\s+/).filter((w) => w.length > 1 && !GENERIC_BRAND_WORDS.has(w));
	const brand = words.join(' ');
	return brand || raw;
}

function listImageFiles() {
	const files = [];
	for (const sub of ['categories', 'businesses']) {
		const dir = join(IMAGES_DIR, sub);
		if (!existsSync(dir)) continue;
		for (const f of readdirSync(dir)) {
			if (/\.(jpe?g|png|webp|avif)$/i.test(f)) files.push(join(dir, f));
		}
	}
	return files.sort();
}

export async function runAudit({ writeReport = true } = {}) {
	const errors = [];
	const warnings = [];
	const seed = loadSeed();
	const categories = parseTaxonomySlugs();
	const covers = parseCategoryCovers();
	const manifest = loadManifest();
	const manifestByFile = new Map(
		manifest.images.map((e) => [e.file.replace(/^\/?(public\/)?/, ''), e]),
	);
	const businesses = seed.businesses ?? [];
	const withCover = businesses.filter((b) => b.coverImage);

	// --- hash every image file on disk ---
	const files = listImageFiles();
	const hashed = new Map(); // rel path -> hash result | { error }
	for (const f of files) {
		const rel = relative(join(ROOT, 'public'), f).replace(/\\/g, '/');
		try {
			hashed.set(rel, await hashImage(f));
		} catch (e) {
			hashed.set(rel, { error: e.message });
			errors.push(`BROKEN ${rel}: ${e.message}`);
		}
	}
	const valid = (p) => {
		const h = hashed.get(p?.replace(/^\//, ''));
		return h && !h.error;
	};

	// 1. every taxonomy category has a distinct cover, file exists + valid
	const coverPaths = new Set();
	for (const slug of categories) {
		const cover = covers[slug];
		if (!cover) {
			errors.push(`MISSING-COVER category '${slug}' has no entry in CATEGORY_COVERS`);
			continue;
		}
		if (coverPaths.has(cover)) {
			errors.push(`DUP-COVER categories share cover file ${cover}`);
		}
		coverPaths.add(cover);
		if (!valid(cover)) errors.push(`MISSING-FILE category '${slug}' cover ${cover} missing or not a valid image`);
	}
	for (const [slug, cover] of Object.entries(covers)) {
		if (!categories.includes(slug)) {
			warnings.push(`EXTRA-COVER CATEGORY_COVERS has '${slug}' which is not in the taxonomy`);
		}
		if (!valid(cover)) errors.push(`MISSING-FILE CATEGORY_COVERS '${slug}' -> ${cover} missing or not a valid image`);
	}

	// 2+3. business covers: exist, valid, unique, never a category cover.
	// Same-brand exception: locations of one brand may share the brand's
	// flagship photo (e.g. the three Monal listings). Different brands
	// sharing a cover is still an error.
	const seenCover = new Map(); // coverImage -> { slug, brand }
	for (const b of withCover) {
		if (!valid(b.coverImage)) {
			errors.push(`MISSING-FILE business '${b.slug}' coverImage ${b.coverImage} missing or not a valid image`);
		}
		if (coverPaths.has(b.coverImage)) {
			errors.push(`WRONG-ASSIGNMENT business '${b.slug}' uses a category-cover file ${b.coverImage} as its own photo`);
		}
		const prev = seenCover.get(b.coverImage);
		if (prev) {
			if (brandName(b) === prev.brand && prev.brand) {
				warnings.push(
					`SAME-BRAND-SHARE ${b.coverImage} shared by '${prev.slug}' and '${b.slug}' (brand '${prev.brand}') — allowed, same brand`,
				);
			} else {
				errors.push(
					`DUP-BUSINESS-COVER ${b.coverImage} shared by '${prev.slug}' and '${b.slug}' (different brands)`,
				);
			}
		} else {
			seenCover.set(b.coverImage, { slug: b.slug, brand: brandName(b) });
		}
	}

	// 4. exact duplicates by SHA-256
	const bySha = new Map();
	for (const [rel, h] of hashed) {
		if (h.error) continue;
		if (bySha.has(h.sha256)) {
			errors.push(`DUP-SHA256 ${rel} is byte-identical to ${bySha.get(h.sha256)}`);
		}
		bySha.set(h.sha256, rel);
	}

	// 5. visually similar by pHash
	const list = [...hashed.entries()].filter(([, h]) => !h.error);
	for (let i = 0; i < list.length; i++) {
		for (let j = i + 1; j < list.length; j++) {
			const d = hammingDistance(list[i][1].phash, list[j][1].phash);
			if (d <= PHASH_SIMILAR_DISTANCE) {
				errors.push(
					`SIMILAR pHash distance ${d} between ${list[i][0]} and ${list[j][0]} (<= ${PHASH_SIMILAR_DISTANCE} = visually similar)`,
				);
			} else if (d <= PHASH_REVIEW_DISTANCE) {
				warnings.push(
					`REVIEW pHash distance ${d} between ${list[i][0]} and ${list[j][0]} (<= ${PHASH_REVIEW_DISTANCE}, human check advised)`,
				);
			}
		}
	}

	// 6. manifest coverage + declared-category match
	for (const [rel] of hashed) {
		if (!manifestByFile.has(rel)) {
			errors.push(`NO-SOURCE ${rel} has no record in docs/image-manifest.json`);
		}
	}
	for (const e of manifest.images) {
		if (!hashed.has(e.file.replace(/^\/?(public\/)?/, ''))) {
			errors.push(`MANIFEST-ORPHAN record for ${e.file} but the file does not exist`);
			continue;
		}
		if (!e.subject || !e.source_url || !e.license) {
			errors.push(`MANIFEST-INCOMPLETE ${e.file} is missing subject / source_url / license`);
		}
	}
	for (const b of withCover) {
		const m = manifestByFile.get(b.coverImage.replace(/^\//, ''));
		if (!m) continue; // already reported as NO-SOURCE
		if (m.category !== b.category) {
			errors.push(
				`WRONG-CATEGORY business '${b.slug}' is category '${b.category}' but its photo is recorded as '${m.category}' (${m.subject})`,
			);
		}
		if (m.kind !== 'business-cover') {
			errors.push(`WRONG-KIND business '${b.slug}' photo ${b.coverImage} is recorded as kind '${m.kind}'`);
		}
	}
	for (const [slug, cover] of Object.entries(covers)) {
		const m = manifestByFile.get(cover.replace(/^\//, ''));
		if (!m) continue;
		if (m.category !== slug) {
			errors.push(
				`WRONG-CATEGORY category cover '${slug}' uses ${cover} recorded as '${m.category}' (${m.subject})`,
			);
		}
		if (m.kind !== 'category-cover') {
			errors.push(`WRONG-KIND category cover '${slug}' file ${cover} is recorded as kind '${m.kind}'`);
		}
	}

	// 7. orphans: files on disk referenced nowhere
	const referenced = new Set([
		...Object.values(covers).map((c) => c.replace(/^\//, '')),
		...withCover.map((b) => b.coverImage.replace(/^\//, '')),
	]);
	for (const [rel] of hashed) {
		if (!referenced.has(rel)) warnings.push(`ORPHAN ${rel} exists on disk but is referenced by no business and no category cover`);
	}

	const summary = {
		date: new Date().toISOString().slice(0, 10),
		categories: categories.length,
		categoryCovers: Object.keys(covers).length,
		businesses: businesses.length,
		businessesWithCover: withCover.length,
		imageFiles: files.length,
		manifestEntries: manifest.images.length,
		errors: errors.length,
		warnings: warnings.length,
	};

	if (writeReport) {
		const lines = [
			'# Image audit report — ReviewGuru Pakistan',
			'',
			`Generated: ${summary.date} — \`node scripts/image-audit.mjs\``,
			'',
			'## Summary',
			'',
			`| Check | Count |`,
			`| --- | ---: |`,
			`| Categories in taxonomy | ${summary.categories} |`,
			`| Category covers in CATEGORY_COVERS | ${summary.categoryCovers} |`,
			`| Businesses in seed | ${summary.businesses} |`,
			`| Businesses with a coverImage | ${summary.businessesWithCover} |`,
			`| Image files under public/images/ | ${summary.imageFiles} |`,
			`| Source records in docs/image-manifest.json | ${summary.manifestEntries} |`,
			`| Errors | ${summary.errors} |`,
			`| Warnings | ${summary.warnings} |`,
			'',
			`Verdict: ${errors.length === 0 ? '**PASS** — no duplicates, no similar pairs, no missing files, no wrong-category assignments.' : `**FAIL** — ${errors.length} error(s), see below.`}`,
			'',
			'## Errors',
			'',
			...(errors.length ? errors.map((e) => `- ${e}`) : ['- None.']),
			'',
			'## Warnings',
			'',
			...(warnings.length ? warnings.map((w) => `- ${w}`) : ['- None.']),
			'',
			'## Notes',
			'',
			'- Exact duplicates are caught by SHA-256; visually similar images by pHash Hamming distance <= 8 (9–12 = human review).',
			'- Same-brand exception: locations of one brand may share the brand\'s flagship photo (same normalized brand name — see brandName() in scripts/image-audit.mjs). Different brands sharing a cover is still an error.',
			'- Every photo is a *representative* licensed photo for its category / business type — none is a photo of the named business itself. See docs/image-sources.md.',
			'- Fallback: no photo → category cover; no category cover → clean icon + colour placeholder. Never another business’s photo.',
			'',
		];
		writeFileSync(REPORT_PATH, lines.join('\n'));
	}

	return { errors, warnings, summary };
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const { errors, warnings, summary } = await runAudit();
	console.log(
		`Image audit: ${summary.imageFiles} files, ${summary.businessesWithCover}/${summary.businesses} businesses with cover, ${summary.categoryCovers}/${summary.categories} category covers — ${errors.length} error(s), ${warnings.length} warning(s). Report: docs/image-audit-report.md`,
	);
	for (const e of errors) console.log(`  ERROR ${e}`);
	for (const w of warnings) console.log(`  WARN  ${w}`);
	process.exit(errors.length ? 1 : 0);
}
