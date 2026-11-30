// ReviewGuru Pakistan — OpenStreetMap batch import.
//
// Pulls REAL business listings from OpenStreetMap (ODbL) via the public
// Overpass API and merges them into src/data/seed.json. Batch import,
// NOT live sync: re-run the script to fetch the next batch / refresh.
//
//   node scripts/osm-import.mjs [--city <slug|all>] [--category <slug|all>]
//                               [--dry-run] [--limit <n>] [--out <path>]
//
// Flags:
//   --city <slug>       One taxonomy city slug (e.g. lahore), or `all`
//                       (default). Repeatable / comma-separated.
//   --category <slug>   One taxonomy category slug (e.g. restaurants),
//                       or `all` (default). Repeatable / comma-separated.
//   --dry-run           Fetch + map + count, but do NOT write seed.json.
//   --limit <n>         Cap new listings per city x category query
//                       (safety valve; default: no cap).
//   --out <path>        Seed file to merge into (default src/data/seed.json).
//   --endpoint <url>    Force a single Overpass endpoint (default: rotate).
//
// Idempotent + resumable: every run dedupes against the seed file, so a
// failed batch can be retried alone with --city/--category and nothing
// is ever imported twice. Progress is written after each city, so a
// crash keeps the cities that already finished.
//
// NEVER fabricates: a listing is kept only with a real OSM name, a real
// mappable category and a resolvable taxonomy city. No address, phone,
// rating or review is ever invented — missing fields stay null (address
// falls back to the city/locality name, which is factual, never made up).
// No reviews are imported at all (OSM has none); OSM listings have 0
// reviews, which is honest.
//
// Licence: OSM data is (c) OpenStreetMap contributors, ODbL 1.0.
// The site must show the attribution in docs/osm-pipeline.md.
//
// Overpass endpoints: the round-robin front https://overpass-api.de
// returns HTTP 406 for /api/interpreter from this sandbox, so the script
// talks to the back-end hosts directly (lz4 / z) and falls back to the
// other public global instances. See docs/osm-pipeline.md for the
// connectivity findings (30 Nov 2026).

import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SEED = join(ROOT, 'src', 'data', 'seed.json');
const TODAY = new Date().toISOString().slice(0, 10); // UTC date, YYYY-MM-DD
const USER_AGENT = 'ReviewGuruPK-data-pipeline/1.0 (bulk OSM import; ODbL)';

// ---------------------------------------------------------------------------
// Overpass endpoints (global coverage only). Order = preference.
// overpass-api.de (round-robin front) is EXCLUDED: it returns HTTP 406
// for /api/interpreter from this sandbox (verified 30 Nov 2026); its
// back-end hosts lz4 / z work. overpass.osm.ch is Switzerland-only and
// overpass.openstreetmap.fr is whitelist-only — both excluded.
// ---------------------------------------------------------------------------
const ENDPOINTS = [
	// lz4 / z are the healthy hosts. kumi / private.coffee hang (no fast
	// failure) when overloaded, so they get a short timeout and fail fast
	// instead of stalling a whole rotation for ~4 minutes.
	{ url: 'https://lz4.overpass-api.de/api/interpreter', timeoutMs: 115000 },
	{ url: 'https://z.overpass-api.de/api/interpreter', timeoutMs: 115000 },
	{ url: 'https://overpass.kumi.systems/api/interpreter', timeoutMs: 25000 },
	{ url: 'https://overpass.private.coffee/api/interpreter', timeoutMs: 25000 },
];

// ---------------------------------------------------------------------------
// Cities: taxonomy slugs + centres + bbox half-width (degrees).
// The bbox is the metro area queried; the city assigned to a listing is
// the NEAREST taxonomy city centre by haversine distance (see
// nearestCity), not the bbox it came from, so overlapping bboxes
// (Islamabad / Rawalpindi) still resolve deterministically.
// ---------------------------------------------------------------------------
export const CITIES = {
	lahore: { name: 'Lahore', lat: 31.5204, lon: 74.3587, r: 0.22 },
	karachi: { name: 'Karachi', lat: 24.8607, lon: 67.0011, r: 0.3 },
	islamabad: { name: 'Islamabad', lat: 33.6844, lon: 73.0479, r: 0.12 },
	rawalpindi: { name: 'Rawalpindi', lat: 33.5651, lon: 73.0169, r: 0.12 },
	faisalabad: { name: 'Faisalabad', lat: 31.4187, lon: 73.0791, r: 0.15 },
	multan: { name: 'Multan', lat: 30.1575, lon: 71.5249, r: 0.15 },
	peshawar: { name: 'Peshawar', lat: 34.0151, lon: 71.5249, r: 0.15 },
	quetta: { name: 'Quetta', lat: 30.1798, lon: 66.975, r: 0.12 },
	sialkot: { name: 'Sialkot', lat: 32.4945, lon: 74.5229, r: 0.1 },
	gujranwala: { name: 'Gujranwala', lat: 32.1877, lon: 74.1945, r: 0.12 },
	hyderabad: { name: 'Hyderabad', lat: 25.396, lon: 68.3578, r: 0.12 },
	murree: { name: 'Murree', lat: 33.9066, lon: 73.3903, r: 0.06 },
	abbottabad: { name: 'Abbottabad', lat: 34.1688, lon: 73.2215, r: 0.08 },
	bahawalpur: { name: 'Bahawalpur', lat: 29.3956, lon: 71.6722, r: 0.1 },
	sargodha: { name: 'Sargodha', lat: 32.0836, lon: 72.6711, r: 0.1 },
	sukkur: { name: 'Sukkur', lat: 27.7052, lon: 68.8574, r: 0.1 },
	larkana: { name: 'Larkana', lat: 27.5589, lon: 68.212, r: 0.08 },
	mardan: { name: 'Mardan', lat: 34.1989, lon: 72.0231, r: 0.08 },
	gujrat: { name: 'Gujrat', lat: 32.5736, lon: 74.1005, r: 0.08 },
	jhelum: { name: 'Jhelum', lat: 32.9335, lon: 73.7267, r: 0.08 },
};

// ---------------------------------------------------------------------------
// OSM tag -> taxonomy mapping. One entry per Overpass filter; first match
// wins. `sub` may be a string, null, or the special value 'CUISINE'
// (resolved from the cuisine=* tag for restaurants).
//
// Groups are the unit of one Overpass query (one city x one group), so a
// timeout only loses that group and it can be retried alone.
// ---------------------------------------------------------------------------
/** @typedef {{ key: string; value: string | null; category: string; sub: string | null | 'CUISINE' }} TagRule */
export const GROUPS = [
	{
		group: 'restaurants',
		category: 'restaurants',
		rules: [
			{ key: 'amenity', value: 'restaurant', category: 'restaurants', sub: 'CUISINE' },
			{ key: 'amenity', value: 'fast_food', category: 'restaurants', sub: 'Fast Food' },
			{ key: 'amenity', value: 'ice_cream', category: 'restaurants', sub: null },
			{ key: 'shop', value: 'bakery', category: 'restaurants', sub: 'Bakery & Desserts' },
			{ key: 'shop', value: 'confectionery', category: 'restaurants', sub: 'Bakery & Desserts' },
		],
	},
	{
		group: 'cafes',
		category: 'cafes',
		rules: [{ key: 'amenity', value: 'cafe', category: 'cafes', sub: null }],
	},
	{
		group: 'hotels',
		category: 'hotels',
		rules: [
			{ key: 'tourism', value: 'hotel', category: 'hotels', sub: null },
			{ key: 'tourism', value: 'guest_house', category: 'hotels', sub: null },
			{ key: 'tourism', value: 'hostel', category: 'hotels', sub: null },
			{ key: 'tourism', value: 'motel', category: 'hotels', sub: null },
		],
	},
	{
		group: 'shopping',
		category: 'shopping',
		rules: [
			{ key: 'shop', value: 'supermarket', category: 'shopping', sub: 'Supermarkets & Grocery' },
			{ key: 'shop', value: 'convenience', category: 'shopping', sub: 'Supermarkets & Grocery' },
			{ key: 'shop', value: 'mall', category: 'shopping', sub: null },
			{ key: 'shop', value: 'department_store', category: 'shopping', sub: null },
			{ key: 'shop', value: 'clothes', category: 'shopping', sub: 'Clothing' },
			{ key: 'shop', value: 'shoes', category: 'shopping', sub: 'Shoes & Footwear' },
			{ key: 'shop', value: 'jewelry', category: 'shopping', sub: 'Jewellery' },
			{ key: 'shop', value: 'electronics', category: 'shopping', sub: 'Electronics' },
			{ key: 'shop', value: 'computer', category: 'shopping', sub: 'Electronics' },
			{ key: 'shop', value: 'mobile_phone', category: 'shopping', sub: 'Mobile Phones' },
			{ key: 'shop', value: 'books', category: 'shopping', sub: 'Books & Stationery' },
			{ key: 'shop', value: 'stationery', category: 'shopping', sub: 'Books & Stationery' },
			{ key: 'shop', value: 'furniture', category: 'shopping', sub: 'Home & Furniture' },
			{ key: 'shop', value: 'interior_decoration', category: 'shopping', sub: 'Home & Furniture' },
			{ key: 'shop', value: 'toys', category: 'shopping', sub: 'Toys & Kids' },
			{ key: 'shop', value: 'gift', category: 'shopping', sub: 'Gifts & Souvenirs' },
			{ key: 'shop', value: 'sports', category: 'shopping', sub: 'Sports & Outdoor' },
			{ key: 'shop', value: 'hardware', category: 'shopping', sub: 'Hardware Store' },
			{ key: 'shop', value: 'pet', category: 'shopping', sub: 'Pet Store' },
			{ key: 'shop', value: 'florist', category: 'shopping', sub: 'Florists' },
			{ key: 'shop', value: 'general', category: 'shopping', sub: null },
			{ key: 'shop', value: 'variety_store', category: 'shopping', sub: null },
		],
	},
	{
		group: 'health-medical',
		category: 'health-medical',
		rules: [
			{ key: 'amenity', value: 'pharmacy', category: 'health-medical', sub: 'Pharmacy' },
			{ key: 'amenity', value: 'hospital', category: 'health-medical', sub: 'Hospital' },
			{ key: 'amenity', value: 'clinic', category: 'health-medical', sub: 'GP / Medical Clinic' },
			{ key: 'amenity', value: 'doctors', category: 'health-medical', sub: 'GP / Medical Clinic' },
			{ key: 'amenity', value: 'dentist', category: 'health-medical', sub: 'Dental Clinic' },
			{ key: 'shop', value: 'optician', category: 'health-medical', sub: 'Optician' },
			{ key: 'healthcare', value: 'laboratory', category: 'health-medical', sub: 'Medical Labs & Diagnostics' },
			{ key: 'healthcare', value: 'physiotherapist', category: 'health-medical', sub: 'Physiotherapy' },
		],
	},
	{
		group: 'beauty-spa',
		category: 'beauty-spa',
		rules: [
			{ key: 'shop', value: 'hairdresser', category: 'beauty-spa', sub: 'HAIRDRESSER' },
			{ key: 'shop', value: 'beauty', category: 'beauty-spa', sub: 'Skincare' },
			{ key: 'leisure', value: 'spa', category: 'beauty-spa', sub: 'Spa & Massage' },
		],
	},
	{
		group: 'automotive',
		category: 'automotive',
		rules: [
			{ key: 'amenity', value: 'fuel', category: 'automotive', sub: null },
			{ key: 'shop', value: 'car_repair', category: 'automotive', sub: null },
			{ key: 'shop', value: 'car', category: 'automotive', sub: null },
			{ key: 'shop', value: 'tyres', category: 'automotive', sub: 'Tyre Shop' },
		],
	},
	{
		group: 'education',
		category: 'education',
		rules: [
			{ key: 'amenity', value: 'school', category: 'education', sub: null },
			{ key: 'amenity', value: 'university', category: 'education', sub: null },
			{ key: 'amenity', value: 'college', category: 'education', sub: null },
			{ key: 'amenity', value: 'kindergarten', category: 'education', sub: null },
		],
	},
	{
		group: 'sports-fitness',
		category: 'sports-fitness',
		rules: [
			{ key: 'leisure', value: 'fitness_centre', category: 'sports-fitness', sub: 'Gym' },
			{ key: 'leisure', value: 'swimming_pool', category: 'sports-fitness', sub: 'Swimming Pool' },
		],
	},
	{
		group: 'services',
		category: 'services',
		rules: [
			{ key: 'amenity', value: 'veterinary', category: 'services', sub: 'Veterinarian' },
		],
	},
	{
		group: 'courier-delivery',
		category: 'courier-delivery',
		rules: [
			{ key: 'amenity', value: 'post_office', category: 'courier-delivery', sub: 'National Postal' },
			{ key: 'office', value: 'courier', category: 'courier-delivery', sub: null },
		],
	},
	{
		group: 'legal-services',
		category: 'legal-services',
		rules: [{ key: 'office', value: 'lawyer', category: 'legal-services', sub: 'Law Firm' }],
	},
	{
		group: 'tours-activities',
		category: 'tours-activities',
		rules: [
			{ key: 'tourism', value: 'attraction', category: 'tours-activities', sub: null },
			{ key: 'tourism', value: 'museum', category: 'tours-activities', sub: 'Cultural & Heritage Tours' },
			{ key: 'tourism', value: 'gallery', category: 'tours-activities', sub: 'Cultural & Heritage Tours' },
		],
	},
	{
		group: 'bars-nightlife',
		category: 'bars-nightlife',
		rules: [
			{ key: 'amenity', value: 'bar', category: 'bars-nightlife', sub: null },
			{ key: 'amenity', value: 'pub', category: 'bars-nightlife', sub: null },
			{ key: 'amenity', value: 'nightclub', category: 'bars-nightlife', sub: null },
		],
	},
];

// cuisine=* value -> taxonomy subcategory (restaurants). First known wins.
const CUISINE_MAP = {
	bbq: 'BBQ & Grill',
	barbecue: 'BBQ & Grill',
	bakery: 'Bakery & Desserts',
	dessert: 'Bakery & Desserts',
	buffet: 'Buffet',
	burger: 'Burgers',
	chinese: 'Chinese',
	fast_food: 'Fast Food',
	indian: 'Indian',
	italian: 'Italian',
	japanese: 'Japanese',
	korean: 'Korean',
	pizza: 'Pizza',
	seafood: 'Seafood',
	pakistani: 'Pakistani & Desi',
	desi: 'Pakistani & Desi',
	thai: 'Thai',
	vegetarian: 'Vegetarian & Vegan',
	vegan: 'Vegetarian & Vegan',
};

// Singular nouns for the factual one-sentence description.
const CATEGORY_NOUN = {
	restaurants: 'restaurant',
	hotels: 'hotel',
	cafes: 'café',
	'shopping': 'shop',
	'health-medical': 'healthcare facility',
	'beauty-spa': 'beauty salon',
	automotive: 'automotive business',
	education: 'educational institution',
	'sports-fitness': 'sports and fitness facility',
	services: 'service business',
	'courier-delivery': 'courier and delivery service',
	'legal-services': 'law firm',
	'tours-activities': 'tourist attraction',
	'bars-nightlife': 'bar',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slugify(text) {
	return text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80);
}

/** Normalised dedupe key: lowercase alphanumerics only. */
function normKey(name) {
	return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function haversineKm(lat1, lon1, lat2, lon2) {
	const R = 6371;
	const dLat = ((lat2 - lat1) * Math.PI) / 180;
	const dLon = ((lon2 - lon1) * Math.PI) / 180;
	const a =
		Math.sin(dLat / 2) ** 2 +
		Math.cos((lat1 * Math.PI) / 180) *
			Math.cos((lat2 * Math.PI) / 180) *
			Math.sin(dLon / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(a));
}

/** Nearest taxonomy city centre to a lat/lon. Always resolves. */
function nearestCity(lat, lon) {
	let best = null;
	let bestD = Infinity;
	for (const [slug, c] of Object.entries(CITIES)) {
		const d = haversineKm(lat, lon, c.lat, c.lon);
		if (d < bestD) {
			bestD = d;
			best = slug;
		}
	}
	return best;
}

/** Normalise an OSM phone tag to +92 where possible; null if unusable. */
function normalisePhone(raw) {
	if (!raw) return null;
	const first = String(raw).split(/[;,]/)[0].trim();
	const digits = first.replace(/[^\d+]/g, '');
	if (!digits) return null;
	let p = digits;
	if (p.startsWith('+92')) {
		// already international
	} else if (p.startsWith('92') && p.length >= 11) {
		p = '+' + p;
	} else if (p.startsWith('0')) {
		p = '+92' + p.slice(1);
	} else if (/^\d{10,11}$/.test(p)) {
		// bare 10/11-digit Pakistani number without trunk 0
		p = '+92' + p;
	} else if (p.startsWith('+')) {
		// foreign number — keep as published
	} else {
		return null;
	}
	const digitCount = p.replace(/\D/g, '').length;
	if (digitCount < 7 || digitCount > 15) return null;
	return p;
}

function normaliseWebsite(raw) {
	if (!raw) return null;
	const w = String(raw).trim().split(/[;,]/)[0].trim();
	if (!w) return null;
	if (/^https?:\/\//i.test(w)) return w;
	if (/^www\./i.test(w)) return 'https://' + w;
	return null; // not a usable URL — never guess one
}

function resolveSubcategory(rule, tags) {
	if (rule.sub === 'CUISINE') {
		const cuisines = String(tags.cuisine || '')
			.split(';')
			.map((s) => s.trim().toLowerCase());
		for (const c of cuisines) {
			if (CUISINE_MAP[c]) return CUISINE_MAP[c];
		}
		return null;
	}
	if (rule.sub === 'HAIRDRESSER') {
		return tags.hairdresser === 'barber' ? 'Barbershop' : 'Hair Salon';
	}
	return rule.sub ?? null;
}

/**
 * Pick the display name. OSM `name` in Pakistan is sometimes Urdu-script
 * only; the site is English, so prefer `name:en` when `name` has no Latin
 * letters at all. If there is no English name, keep the real Urdu name —
 * it is still the business's real name — and the slug falls back to
 * `listing-{type}-{id}` (see below).
 */
function pickName(tags) {
	const name = (tags.name || '').trim();
	const nameEn = (tags['name:en'] || '').trim();
	if (name && /[A-Za-z]/.test(name)) return name;
	if (nameEn) return nameEn;
	return name;
}
function matchRule(tags) {
	for (const group of GROUPS) {
		for (const rule of group.rules) {
			if (tags[rule.key] === rule.value) return rule;
		}
	}
	return null;
}

function buildAddress(tags, cityName) {
	const street = [tags['addr:housenumber'], tags['addr:street']]
		.filter(Boolean)
		.join(' ')
		.trim();
	const locality = tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:district'] || '';
	const parts = [street, locality, tags['addr:city'] || cityName].filter(Boolean);
	// No street info at all -> the city/locality name itself. Factual, never invented.
	return parts.join(', ');
}

function buildDescription(category, subcategory, cityName, tags) {
	const noun = CATEGORY_NOUN[category] || 'business';
	let desc = `A ${noun} in ${cityName}.`;
	if (subcategory && category === 'restaurants') {
		desc += ` Serves ${subcategory} cuisine.`;
	}
	return desc;
}

// ---------------------------------------------------------------------------
// Overpass fetching (rotating endpoints, exponential backoff)
// ---------------------------------------------------------------------------
async function overpassQuery(query, forcedEndpoint) {
	const endpoints = forcedEndpoint
		? [{ url: forcedEndpoint, timeoutMs: 115000 }]
		: ENDPOINTS;
	let attempt = 0;
	const maxAttempts = 12;
	while (attempt < maxAttempts) {
		const ep = endpoints[attempt % endpoints.length];
		attempt++;
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), ep.timeoutMs);
		try {
			const res = await fetch(ep.url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
					'User-Agent': USER_AGENT,
				},
				body: 'data=' + encodeURIComponent(query),
				signal: ctrl.signal,
			});
			clearTimeout(timer);
			if (res.status === 502 || res.status === 429 || res.status === 504 || res.status === 406) {
				const wait = Math.min(10000 * 2 ** (attempt - 1), 120000);
				console.log(`    overpass ${res.status} @ ${ep.url} — retry in ${wait / 1000}s (attempt ${attempt}/${maxAttempts})`);
				await sleep(wait);
				continue;
			}
			if (!res.ok) {
				console.log(`    overpass HTTP ${res.status} @ ${ep.url} — retry`);
				await sleep(15000);
				continue;
			}
			const data = await res.json();
			if (!Array.isArray(data.elements)) throw new Error('unexpected Overpass response shape');
			return data.elements;
		} catch (err) {
			clearTimeout(timer);
			const wait = Math.min(10000 * 2 ** (attempt - 1), 120000);
			console.log(`    overpass ${err.name || 'error'} @ ${ep.url} — retry in ${wait / 1000}s (attempt ${attempt}/${maxAttempts})`);
			await sleep(wait);
		}
	}
	throw new Error(`Overpass query failed after ${maxAttempts} attempts`);
}

function buildGroupQuery(group, citySlug) {
	const c = CITIES[citySlug];
	const bbox = [c.lat - c.r, c.lon - c.r, c.lat + c.r, c.lon + c.r]
		.map((n) => n.toFixed(4))
		.join(',');
	const filters = group.rules
		.map((r) => `nwr["${r.key}"="${r.value}"](${bbox})`)
		.join(';\n  ');
	return `[out:json][timeout:110];\n(\n  ${filters};\n);\nout center tags;`;
}

// ---------------------------------------------------------------------------
// Element -> Business
// ---------------------------------------------------------------------------
function elementToBusiness(el, stats) {
	const tags = el.tags || {};
	const rawName = pickName(tags);
	if (!rawName || rawName.length < 2 || /^\d+$/.test(rawName)) {
		stats.droppedNoName++;
		return null;
	}
	const rule = matchRule(tags);
	if (!rule) {
		stats.droppedUnmapped++;
		return null;
	}
	// Coordinates: node lat/lon, or way/relation centre.
	const lat = el.lat ?? el.center?.lat;
	const lon = el.lon ?? el.center?.lon;
	if (lat == null || lon == null) {
		stats.droppedNoCoords++;
		return null;
	}
	const citySlug = nearestCity(lat, lon);
	const cityName = CITIES[citySlug].name;
	const category = rule.category;
	const subcategory = resolveSubcategory(rule, tags);
	return {
		slug: '', // assigned by the caller (needs global uniqueness)
		name: rawName,
		category,
		subcategory,
		city: citySlug,
		cityName,
		address: buildAddress(tags, cityName),
		phone: normalisePhone(tags.phone || tags['contact:phone']),
		website: normaliseWebsite(tags.website || tags['contact:website']),
		description: buildDescription(category, subcategory, cityName, tags),
		coverImage: null,
		priceRange: null,
		addedDate: TODAY,
		source: `OpenStreetMap ${el.type}/${el.id}`,
		_osmKey: `${el.type}/${el.id}`,
		_dedupeKey: `${normKey(rawName)}|${citySlug}|${category}`,
	};
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
	const opts = { cities: null, categories: null, dryRun: false, limit: null, out: DEFAULT_SEED, endpoint: null };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--city') (opts.cities ??= []).push(...next().split(',').map((s) => s.trim()));
		else if (a === '--category') (opts.categories ??= []).push(...next().split(',').map((s) => s.trim()));
		else if (a === '--dry-run') opts.dryRun = true;
		else if (a === '--limit') opts.limit = Number(next());
		else if (a === '--out') opts.out = next();
		else if (a === '--endpoint') opts.endpoint = next();
		else if (a === '--help' || a === '-h') {
			console.log(`Usage: node scripts/osm-import.mjs [--city <slug|all>] [--category <slug|all>] [--dry-run] [--limit <n>] [--out <path>] [--endpoint <url>]\nCities: ${Object.keys(CITIES).join(', ')}\nCategories: ${[...new Set(GROUPS.map((g) => g.category))].join(', ')}`);
			process.exit(0);
		} else {
			console.error(`osm-import: unknown argument ${a}`);
			process.exit(1);
		}
	}
	if (!opts.cities || opts.cities.includes('all')) opts.cities = Object.keys(CITIES);
	if (!opts.categories || opts.categories.includes('all')) opts.categories = [...new Set(GROUPS.map((g) => g.category))];
	for (const c of opts.cities) {
		if (!CITIES[c]) {
			console.error(`osm-import: unknown city ${c}`);
			process.exit(1);
		}
	}
	for (const cat of opts.categories) {
		if (!GROUPS.some((g) => g.category === cat)) {
			console.error(`osm-import: unknown category ${cat}`);
			process.exit(1);
		}
	}
	return opts;
}

function loadSeed(path) {
	if (!existsSync(path)) return { businesses: [], reviews: [], professionals: [] };
	const parsed = JSON.parse(readFileSync(path, 'utf-8'));
	return {
		businesses: Array.isArray(parsed.businesses) ? parsed.businesses : [],
		reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
		professionals: Array.isArray(parsed.professionals) ? parsed.professionals : [],
	};
}

function saveSeed(path, seed) {
	const tmp = path + '.tmp';
	writeFileSync(tmp, JSON.stringify(seed, null, 2) + '\n', 'utf-8');
	renameSync(tmp, path);
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const seed = loadSeed(opts.out);
	console.log(`osm-import: seed has ${seed.businesses.length} businesses, ${seed.reviews.length} reviews, ${seed.professionals.length} professionals`);
	console.log(`osm-import: date ${TODAY} | cities: ${opts.cities.join(', ')} | categories: ${opts.categories.join(', ')}${opts.dryRun ? ' | DRY RUN' : ''}`);

	// Dedupe indexes over the live seed (hand-verified entries are kept).
	const usedSlugs = new Set(seed.businesses.map((b) => b.slug));
	const usedDedupe = new Set(
		seed.businesses.map((b) => `${normKey(b.name)}|${b.city}|${b.category}`),
	);
	const usedOsm = new Set(
		seed.businesses
			.map((b) => (typeof b.source === 'string' && b.source.startsWith('OpenStreetMap ') ? b.source.slice('OpenStreetMap '.length) : null))
			.filter(Boolean),
	);
	// Hand-verified seed entries ONLY (source is a URL, not "OpenStreetMap ..."),
	// keyed by name+city (any category): an OSM duplicate of one of these is
	// dropped in favour of the verified entry. FROZEN at load.
	const seedNameCity = new Set(
		seed.businesses
			.filter((b) => !(typeof b.source === 'string' && b.source.startsWith('OpenStreetMap ')))
			.map((b) => `${normKey(b.name)}|${b.city}`),
	);
	// Same-name-same-city under a DIFFERENT category, seen during this run
	// (usually one real place tagged twice, e.g. bakery + restaurant).
	// Dropped too, but counted separately from seed duplicates.
	const usedNameCity = new Set(seedNameCity);

	const stats = {
		fetched: 0,
		added: 0,
		droppedNoName: 0,
		droppedUnmapped: 0,
		droppedNoCoords: 0,
		droppedDupOsm: 0,
		droppedDupName: 0,
		droppedDupSeed: 0,
		droppedDupNameCity: 0,
		byCity: {},
		byCategory: {},
		failedQueries: [],
	};
	const newBusinesses = [];

	function uniqueSlug(base) {
		let slug = base;
		let n = 2;
		while (usedSlugs.has(slug)) slug = `${base}-${n++}`;
		usedSlugs.add(slug);
		return slug;
	}

	for (const citySlug of opts.cities) {
		for (const group of GROUPS) {
			if (!opts.categories.includes(group.category)) continue;
			const label = `${citySlug}/${group.group}`;
			console.log(`\n[${label}] querying Overpass ...`);
			let elements;
			try {
				elements = await overpassQuery(buildGroupQuery(group, citySlug), opts.endpoint);
			} catch (err) {
				console.log(`[${label}] FAILED: ${err.message} — retry later with --city ${citySlug} --category ${group.category}`);
				stats.failedQueries.push(label);
				continue;
			}
			stats.fetched += elements.length;
			console.log(`[${label}] fetched ${elements.length} elements`);
			let addedHere = 0;
			for (const el of elements) {
				if (usedOsm.has(`${el.type}/${el.id}`)) {
					stats.droppedDupOsm++;
					continue;
				}
				const b = elementToBusiness(el, stats);
				if (!b) continue;
				if (usedDedupe.has(b._dedupeKey)) {
					stats.droppedDupName++;
					continue;
				}
				if (seedNameCity.has(`${normKey(b.name)}|${b.city}`)) {
					stats.droppedDupSeed++;
					continue;
				}
				if (usedNameCity.has(`${normKey(b.name)}|${b.city}`)) {
					stats.droppedDupNameCity++;
					continue;
				}
				// Slug: if the name slugifies to nothing (e.g. Urdu-script
				// name with no name:en), fall back to listing-{type}-{id}
				// instead of a bare city slug.
				const namePart = slugify(b.name);
				const base = namePart ? slugify(`${b.name}-${b.city}`) : `listing-${el.type}-${el.id}`;
				b.slug = uniqueSlug(base);
				delete b._osmKey;
				delete b._dedupeKey;
				usedDedupe.add(`${normKey(b.name)}|${b.city}|${b.category}`);
				usedOsm.add(`${el.type}/${el.id}`);
				usedNameCity.add(`${normKey(b.name)}|${b.city}`);
				newBusinesses.push(b);
				stats.added++;
				addedHere++;
				stats.byCity[b.city] = (stats.byCity[b.city] || 0) + 1;
				stats.byCategory[b.category] = (stats.byCategory[b.category] || 0) + 1;
				if (opts.limit && addedHere >= opts.limit) break;
			}
			console.log(`[${label}] added ${addedHere} new listings`);
			// Be polite to the public instances.
			await sleep(5000);
		}
		// Persist after each city so a crash keeps finished cities.
		if (!opts.dryRun && newBusinesses.length > 0) {
			seed.businesses.push(...newBusinesses);
			saveSeed(opts.out, seed);
			console.log(`\n[${citySlug}] saved — seed now has ${seed.businesses.length} businesses`);
			newBusinesses.length = 0;
		}
	}

	if (opts.dryRun) {
		console.log(`\nDRY RUN — would have added ${stats.added} listings; seed file untouched.`);
	} else if (newBusinesses.length > 0) {
		seed.businesses.push(...newBusinesses);
		saveSeed(opts.out, seed);
	}

	console.log('\n=== OSM IMPORT SUMMARY ===');
	console.log(JSON.stringify({ date: TODAY, ...stats, totalBusinessesNow: seed.businesses.length }, null, 2));
	if (stats.failedQueries.length > 0) {
		console.log(`\nFAILED QUERIES (retry with --city/--category): ${stats.failedQueries.join(', ')}`);
	}
}

await main();
