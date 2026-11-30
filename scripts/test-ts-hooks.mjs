// Test-only resolve hook for scripts/test-auth.mjs.
//
// Plain `node` (v22.18+ / v24) strips types from .ts files, but it
// does NOT resolve the codebase's extensionless relative imports
// ('./db' -> './db.ts'), which Astro/Vite resolves at build time.
// This hook maps an extensionless relative specifier to its .ts file
// so the pure-function tests can import src/lib/*.ts directly with
// no build step and no extra dependency. It is used ONLY by the
// test script (via module.register); it is never loaded by the app.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
	if (
		(context.parentURL?.endsWith('.ts') ?? false) &&
		(specifier.startsWith('./') || specifier.startsWith('../')) &&
		!/\.[a-z0-9]+$/i.test(specifier)
	) {
		const parentPath = fileURLToPath(context.parentURL);
		const base = join(dirname(parentPath), specifier);
		for (const candidate of [`${base}.ts`, join(base, 'index.ts')]) {
			if (existsSync(candidate)) {
				return { url: pathToFileURL(candidate).href, shortCircuit: true };
			}
		}
	}
	return nextResolve(specifier, context);
}
