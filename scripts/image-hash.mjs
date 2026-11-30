// ReviewGuru Pakistan — image hashing (Worker A).
// Computes SHA-256 (exact-duplicate detection) + a DCT-based perceptual
// hash (pHash, visually-similar detection) for an image file.
// pHash method (standard, open-source approach, no paid service):
//   1. downscale to 32x32 and convert to greyscale (sharp),
//   2. 2-D DCT-II, keep the top-left 8x8 low-frequency coefficients,
//   3. threshold at their median (excluding the DC term) -> 64-bit hash.
// Two images are "visually similar" when their pHash Hamming distance is
// small; scripts/image-audit.mjs flags distance <= 8, and anything
// <= 12 deserves a human look. SHA-256 equality means byte-identical.
//
// Requires `sharp` (free, OSS). It is a direct dependency in package.json.
//
// Usage:
//   node scripts/image-hash.mjs <file> [<file> ...]   print JSON per file
//   node scripts/image-hash.mjs --compare <a> <b>     print Hamming distance
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

export const PHASH_SIZE = 32;
export const PHASH_SIMILAR_DISTANCE = 8;
export const PHASH_REVIEW_DISTANCE = 12;

/** SHA-256 hex of a buffer. */
export function sha256Hex(buf) {
	return createHash('sha256').update(buf).digest('hex');
}

/** 1-D DCT-II of a length-n array (naive O(n^2); n = 32, trivial). */
function dct1d(input) {
	const n = input.length;
	const out = new Float64Array(n);
	for (let k = 0; k < n; k++) {
		let sum = 0;
		for (let i = 0; i < n; i++) {
			sum += input[i] * Math.cos(((2 * i + 1) * k * Math.PI) / (2 * n));
		}
		out[k] = sum;
	}
	return out;
}

/** 2-D DCT-II (separable: rows then columns). Input: Float64Array 32x32. */
function dct2d(input, n) {
	const rows = new Float64Array(n * n);
	for (let y = 0; y < n; y++) {
		rows.set(dct1d(input.slice(y * n, (y + 1) * n)), y * n);
	}
	const out = new Float64Array(n * n);
	for (let x = 0; x < n; x++) {
		const col = new Float64Array(n);
		for (let y = 0; y < n; y++) col[y] = rows[y * n + x];
		const d = dct1d(col);
		for (let y = 0; y < n; y++) out[y * n + x] = d[y];
	}
	return out;
}

/** pHash of a 32x32 greyscale pixel array -> 16-char hex string. */
export function phashFromPixels(pixels, size = PHASH_SIZE) {
	const dct = dct2d(Float64Array.from(pixels), size);
	// Top-left 8x8 low-frequency coefficients, skipping DC [0,0].
	const coeffs = [];
	for (let y = 0; y < 8; y++) {
		for (let x = 0; x < 8; x++) {
			if (x === 0 && y === 0) continue;
			coeffs.push(dct[y * size + x]);
		}
	}
	const sorted = [...coeffs].sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	let bits = 0n;
	for (const c of coeffs) {
		bits = (bits << 1n) | (c > median ? 1n : 0n);
	}
	// 63 bits; pad to a fixed 16 hex chars.
	return bits.toString(16).padStart(16, '0');
}

/** Hamming distance between two pHash hex strings. */
export function hammingDistance(a, b) {
	const x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
	let d = 0;
	let v = x;
	while (v) {
		d += Number(v & 1n);
		v >>= 1n;
	}
	return d;
}

/**
 * Hash one image file. Returns { file, sha256, phash, width, height,
 * format, bytes }. Throws on unreadable / non-image files.
 */
export async function hashImage(file) {
	const buf = await readFile(file);
	const meta = await sharp(buf).metadata();
	if (!meta.format || !meta.width || !meta.height) {
		throw new Error(`not a readable image: ${file}`);
	}
	const { data } = await sharp(buf)
		.resize(PHASH_SIZE, PHASH_SIZE, { fit: 'fill' })
		.greyscale()
		.raw()
		.toBuffer({ resolveWithObject: true });
	return {
		file,
		sha256: sha256Hex(buf),
		phash: phashFromPixels(data),
		width: meta.width,
		height: meta.height,
		format: meta.format,
		bytes: buf.length,
	};
}

// --- CLI -------------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
	const args = process.argv.slice(2);
	if (args[0] === '--compare' && args.length === 3) {
		const [a, b] = await Promise.all([hashImage(args[1]), hashImage(args[2])]);
		const d = hammingDistance(a.phash, b.phash);
		console.log(
			JSON.stringify({
				a: args[1],
				b: args[2],
				sha256Equal: a.sha256 === b.sha256,
				phashDistance: d,
				similar: d <= PHASH_SIMILAR_DISTANCE,
			}),
		);
	} else if (args.length > 0 && !args.includes('--help')) {
		for (const f of args) {
			try {
				console.log(JSON.stringify(await hashImage(f)));
			} catch (e) {
				console.error(`ERROR ${f}: ${e.message}`);
				process.exitCode = 1;
			}
		}
	} else {
		console.log(
			'Usage: node scripts/image-hash.mjs <file> [...] | node scripts/image-hash.mjs --compare <a> <b>',
		);
		process.exit(1);
	}
}
