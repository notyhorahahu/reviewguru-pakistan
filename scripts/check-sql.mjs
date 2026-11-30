// ReviewGuru Pakistan — SQL-injection guard (Phase 5, SEC-05).
// Run: npm run check-sql   (exit 0 = pass, 1 = violation found)
//
// RULE (see docs/security-rules.md): every SQL statement in src/ uses
// $n placeholders + a params array. NEVER build SQL by interpolating a
// value into the query text — not a filter value, not a LIMIT, not an
// ORDER BY. This script fails if it finds:
//   1. A template literal passed to query() containing ${...}, except
//      the allowlisted module-internal constant ${USER_COLUMNS} in
//      src/lib/auth.ts (a fixed column list defined in that same file,
//      never user input — it is the ONE exception, and it must stay a
//      file-local constant, never a function argument).
//   2. String concatenation (`+`) inside a query() call.
//   3. A `.query(` call anywhere outside src/lib/db.ts (all DB access
//      goes through the db.ts query() helper — project convention).
//   4. `${...}` next to ORDER BY / LIMIT / OFFSET anywhere in src/.
//
// It does NOT execute anything and needs no DB. Deliberately dumb
// (regex, not a parser): false positives are fixed by restructuring
// the query, not by weakening this script.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const ALLOWED_INTERPOLATION = new Set(['USER_COLUMNS']);

function files(dir) {
	const out = [];
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) out.push(...files(path));
		else if (/\.(ts|astro)$/.test(entry)) out.push(path);
	}
	return out;
}

const findings = [];

for (const file of files(SRC)) {
	const rel = file.split('/src/')[1];
	const text = readFileSync(file, 'utf-8');
	const lines = text.split('\n');

	// 1 + 2: template literals / concatenation inside query(...) calls.
	// Match query( ... `...` ... ) across lines (non-greedy to the
	// first backtick-close); a query call never spans more than a
	// handful of lines in this codebase.
	const queryCalls = text.matchAll(/query\s*\(([\s\S]{0,2000}?)\)/g);
	for (const call of queryCalls) {
		const body = call[1] ?? '';
		const callLine = text.slice(0, call.index).split('\n').length;
		const templates = body.matchAll(/`([^`]*)`/g);
		for (const tpl of templates) {
			for (const interp of tpl[1].matchAll(/\$\{([^}]+)\}/g)) {
				const name = interp[1].trim();
				if (!ALLOWED_INTERPOLATION.has(name)) {
					findings.push(
						`${rel}:${callLine}: query() template literal interpolates \${${name}} — use a $n parameter instead`,
					);
				}
			}
		}
		// String concatenation building the query text. Strip the
		// contents of every string/template literal from the WHOLE call
		// body first (a '+' INSIDE SQL text, e.g.
		// `failed_login_attempts + 1`, is SQL arithmetic and fine),
		// then look at the first argument (up to the first comma
		// outside a literal): a '+' left there is JS concatenation.
		const bodyNoStrings = body
			.replace(/'(?:[^'\\]|\\.)*'/g, "''")
			.replace(/"(?:[^"\\]|\\.)*"/g, '""')
			.replace(/`(?:[^`\\]|\\.)*`/g, '``');
		const firstArg = bodyNoStrings.split(',')[0] ?? '';
		if (firstArg.includes('+')) {
			findings.push(
				`${rel}:${callLine}: query() first argument uses string concatenation (+) — use $n parameters instead`,
			);
		}
	}

	// 3: direct .query( outside db.ts.
	if (rel !== 'lib/db.ts' && /\.query\s*\(/.test(text)) {
		const n = lines.findIndex((l) => /\.query\s*\(/.test(l)) + 1;
		findings.push(
			`${rel}:${n}: direct .query() call — all DB access must go through src/lib/db.ts query()`,
		);
	}

	// 4: interpolation next to ORDER BY / LIMIT / OFFSET.
	lines.forEach((line, i) => {
		if (/(ORDER BY|LIMIT|OFFSET)\s*\$\{/i.test(line)) {
			findings.push(
				`${rel}:${i + 1}: ORDER BY / LIMIT / OFFSET interpolates a value — allowlist the value or pass it as a $n parameter`,
			);
		}
	});
}

if (findings.length > 0) {
	console.error('check-sql: FAIL — parameterised-SQL violations found:');
	for (const f of findings) console.error(`  - ${f}`);
	console.error('See docs/security-rules.md (SEC-05 rule).');
	process.exit(1);
}
console.log('check-sql: OK — no SQL string-interpolation found in src/.');
