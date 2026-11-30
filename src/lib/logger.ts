// ReviewGuru Pakistan — structured server logging (Phase 5, SEC-09).
//
// One JSON object per line on stdout; Vercel captures stdout, so these
// lines are the production log. Shape (every line):
//   { ts, level, msg, requestId?, route?, status?, durationMs?, error? }
//
// NEVER log: passwords, session/token values, raw IPs, DATABASE_URL or
// any credential. IPs are logged only as SHA-256 hashes (see hashIp in
// security.ts) and only when a caller explicitly passes one in. Error
// objects are reduced to { name, message, code? } — never a stack
// containing a connection string, and never the raw error when it may
// embed one. Keep messages short and greppable: the daily-check script
// greps for `db_fallback` to spot degraded mode (SEC-03).

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogFields {
	/** Per-request correlation ID (set by src/middleware.ts). */
	requestId?: string;
	/** Route or module emitting the line, e.g. 'GET /biz/[slug]' or 'content.loadFromDb'. */
	route?: string;
	/** HTTP status, when the line describes a request/response. */
	status?: number;
	/** Request duration in ms, when known. */
	durationMs?: number;
	/** Anything else structured and safe to log (counts, flags). Never secrets. */
	[key: string]: unknown;
}

function errorInfo(err: unknown): { name: string; message: string; code?: string } | undefined {
	if (err === undefined || err === null) return undefined;
	if (err instanceof Error) {
		const withCode = err as Error & { code?: unknown };
		const info: { name: string; message: string; code?: string } = {
			name: err.name,
			message: err.message,
		};
		if (typeof withCode.code === 'string') info.code = withCode.code;
		return info;
	}
	return { name: 'UnknownError', message: String(err) };
}

export function log(
	level: LogLevel,
	msg: string,
	fields: LogFields = {},
	err?: unknown,
): void {
	const { requestId, route, status, durationMs, ...rest } = fields;
	const line: Record<string, unknown> = {
		ts: new Date().toISOString(),
		level,
		msg,
	};
	if (requestId) line.requestId = requestId;
	if (route) line.route = route;
	if (typeof status === 'number') line.status = status;
	if (typeof durationMs === 'number') line.durationMs = durationMs;
	for (const [k, v] of Object.entries(rest)) {
		if (v !== undefined) line[k] = v;
	}
	const info = errorInfo(err);
	if (info) line.error = info;
	// JSON.stringify cannot throw on this shape (plain data only).
	// eslint-disable-next-line no-console
	console.log(JSON.stringify(line));
}

export function logInfo(msg: string, fields: LogFields = {}): void {
	log('info', msg, fields);
}

export function logWarn(msg: string, fields: LogFields = {}, err?: unknown): void {
	log('warn', msg, fields, err);
}

export function logError(msg: string, fields: LogFields = {}, err?: unknown): void {
	log('error', msg, fields, err);
}
