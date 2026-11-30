// ReviewGuru Pakistan — request middleware (Phase 5, SEC-04 / SEC-09).
//
// Three lightweight jobs, nothing else:
//   (a) Correlation ID — crypto.randomUUID() per request, returned as
//       the `x-request-id` response header and stashed on
//       context.locals.requestId so the logger can attach it to every
//       line for that request (grep one ID, see the whole request).
//   (b) Per-IP rate limiting for /api/* routes (except /api/health,
//       which monitoring must always reach). Uses the shared per-instance
//       apiLimiter from src/lib/rate-limit.ts (100/min/IP); on excess
//       returns 429 with Retry-After. HONEST LIMIT: this is a
//       per-instance guard only — Vercel functions do not share memory
//       (see the header note in rate-limit.ts). Auth routes get their
//       own DB-backed lockout in auth.ts; this middleware never gates
//       auth and never decides who may do what.
//   (c) One request log line per request (method, path, status,
//       duration, requestId) via the structured logger. NO raw IPs are
//       logged — the limiter key uses hashIp (SHA-256) only.
//
// No auth gating here (the API worker owns auth checks per-route).
// Cache-Control for public HTML pages is also set here (SEC-04):
// `public, s-maxage=60, stale-while-revalidate=300` on successful GET
// HTML responses, so the CDN serves repeat hits without re-rendering.
// API responses, non-GETs, and non-200s are never given that header
// (health sets its own `no-store`).

import { randomUUID } from 'node:crypto';
import { defineMiddleware } from 'astro:middleware';
import { hashIp } from './lib/auth';
import { logInfo } from './lib/logger';
import { apiLimiter } from './lib/rate-limit';

export const onRequest = defineMiddleware(async (context, next) => {
	const requestId = randomUUID();
	(context.locals as Record<string, unknown>).requestId = requestId;
	const started = Date.now();
	const { pathname } = context.url;

	// (b) Per-IP rate limit on API routes (health exempt — monitoring).
	if (pathname.startsWith('/api/') && pathname !== '/api/health') {
		const ipHash = hashIp(context.clientAddress);
		const key = `api:${ipHash ?? 'unknown'}`;
		const result = apiLimiter.check(key);
		if (!result.allowed) {
			const retryAfter = Math.max(
				1,
				Math.ceil((result.resetAt - Date.now()) / 1000),
			);
			logInfo('rate_limited', {
				requestId,
				route: `${context.request.method} ${pathname}`,
				status: 429,
				durationMs: Date.now() - started,
			});
			return new Response(
				JSON.stringify({ error: 'Too many requests. Try again shortly.' }),
				{
					status: 429,
					headers: {
						'content-type': 'application/json',
						'retry-after': String(retryAfter),
						'x-request-id': requestId,
					},
				},
			);
		}
	}

	const response = await next();

	// (a) Correlation ID on every response.
	response.headers.set('x-request-id', requestId);

	// (SEC-04) CDN cache for public HTML pages only.
	if (
		context.request.method === 'GET' &&
		!pathname.startsWith('/api/') &&
		response.status === 200 &&
		(response.headers.get('content-type') ?? '').includes('text/html')
	) {
		response.headers.set(
			'cache-control',
			'public, s-maxage=60, stale-while-revalidate=300',
		);
	}

	// (c) Request log line.
	logInfo('request', {
		requestId,
		route: `${context.request.method} ${pathname}`,
		status: response.status,
		durationMs: Date.now() - started,
	});

	return response;
});
