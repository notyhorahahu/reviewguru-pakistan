// Test-only resolve hook for scripts/test-journey-db.mjs.
//
// Two jobs (test-only, never loaded by the app):
//  1. Redirect the './db' import of src/lib/auth.ts, reviews.ts and
//     moderation.ts to scripts/test-db-pgmem.mjs (the in-memory
//     pg-mem stand-in), so the real DB-backed functions run without
//     Neon and without any network.
//  2. Resolve extensionless relative imports ('./validation' ->
//     './validation.ts') the way Astro/Vite does at build time —
//     same job as scripts/test-ts-hooks.mjs (re-implemented here so
//     this one hook is sufficient on its own).
//
// Register BEFORE any src/lib import:
//   import { register } from 'node:module';
//   register('./test-db-hooks.mjs', import.meta.url);

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STUB_URL = pathToFileURL(
	join(dirname(fileURLToPath(import.meta.url)), 'test-db-pgmem.mjs'),
).href;

export async function resolve(specifier, context, nextResolve) {
	const parentURL = context.parentURL ?? '';
	const parentIsSrcLib =
		parentURL.includes('/src/lib/') && parentURL.endsWith('.ts');

	// (1) DB stand-in: any src/lib/*.ts importing './db' gets pg-mem.
	if (parentIsSrcLib && (specifier === './db' || specifier === './db.ts')) {
		return { url: STUB_URL, shortCircuit: true };
	}

	// (2) Extensionless relative import -> .ts file (Astro/Vite behaviour).
	if (
		parentURL.endsWith('.ts') &&
		(specifier.startsWith('./') || specifier.startsWith('../')) &&
		!/\.[a-z0-9]+$/i.test(specifier)
	) {
		const parentPath = fileURLToPath(parentURL);
		const base = join(dirname(parentPath), specifier);
		for (const candidate of [`${base}.ts`, join(base, 'index.ts')]) {
			if (existsSync(candidate)) {
				return { url: pathToFileURL(candidate).href, shortCircuit: true };
			}
		}
	}
	return nextResolve(specifier, context);
}
