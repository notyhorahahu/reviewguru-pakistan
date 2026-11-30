// ReviewGuru Pakistan — PostgreSQL pool.
// Mirrors the Rozgar Raasta Pakistan pattern exactly: one shared Pool,
// SSL on for any non-localhost host (Neon pooled endpoints require it),
// no SSL for local PostgreSQL. All DB access in this project goes
// through this module — no other file imports 'pg' directly.
//
// SEC-02 (Phase 5): TLS is VERIFIED, not just encrypted. The old code
// used `ssl: { rejectUnauthorized: false }`, which let any certificate
// terminate the connection (MITM could read the DATABASE_URL password
// and all rows in transit). Neon serves a certificate chaining to the
// public ISRG Root X1 (Let's Encrypt) — see
// https://neon.com/docs/connect/connect-securely ("Neon uses the public
// ISRG Root X1 certificate"). The PEM below is that public root
// certificate (downloaded 30 Nov 2026 from
// https://letsencrypt.org/certs/isrgrootx1.pem; SHA-256 fingerprint
// 96:BC:EC:06:26:49:76:F3:74:60:77:9A:CF:28:C5:A7:CF:E8:A3:C0:AA:E1:
// 1A:8F:FC:EE:05:C0:BD:DF:08:C6 — verify with
// `openssl x509 -in certs/isrg-root-x1.pem -noout -fingerprint -sha256`).
// A public CA certificate is NOT a secret; the same PEM is committed
// at certs/isrg-root-x1.pem as the verifiable source. It is embedded
// here (rather than read from disk) because the Vercel serverless
// bundle cannot be relied on to ship files outside src/.
// With `ca` set, Node trusts ONLY this root for the DB connection and
// verifies the hostname — equivalent to libpq sslmode=verify-full.
//
// GOTCHA (node-postgres): when the connection string contains an
// `sslmode` parameter, pg parses it into its own ssl config and
// SILENTLY IGNORES the `ssl` object passed to the Pool — so the CA
// below would never be used. Neon's console connection strings ship
// `?sslmode=require&channel_binding=require`. We therefore strip
// `sslmode` from the URL before handing it to pg, so the `ssl` object
// here is the single, authoritative TLS configuration. `channel_binding`
// is left in place (pg ignores unknown params; Neon honours it).
//
// SEC-04 (Phase 5): pool + query timeouts, so a hung DB can never hang
// a serverless function forever. connectionTimeoutMillis 5s,
// query_timeout 10s (pg sets statement_timeout per query), idle 30s.

import pg from 'pg';
import { logError } from './logger';

// ISRG Root X1 (Let's Encrypt) — public root CA, see header comment.
// Valid 4 Jun 2015 – 4 Jun 2035. Fingerprint above.
const NEON_CA = `-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----`;

let pool: pg.Pool | null = null;

/**
 * Strip `sslmode` from a Postgres connection string. node-postgres
 * parses `sslmode` out of the URL into its own ssl config and then
 * silently ignores the `ssl` object passed to the Pool — so without
 * this, the verified-TLS config in getPool() would never apply.
 * Returns the original string unchanged if it cannot be parsed.
 */
export function stripSslMode(connectionString: string): string {
	try {
		const url = new URL(connectionString);
		if (!url.searchParams.has('sslmode')) return connectionString;
		url.searchParams.delete('sslmode');
		return url.toString();
	} catch {
		return connectionString;
	}
}

export function getPool(): pg.Pool {
	if (pool) return pool;
	const connectionString =
		process.env.DATABASE_URL ?? import.meta.env.DATABASE_URL;
	if (!connectionString) {
		throw new Error(
			'DATABASE_URL is not set. Set it in .env (local testing) or in the Vercel project env vars (production).',
		);
	}
	const isLocal =
		connectionString.includes('localhost') ||
		connectionString.includes('127.0.0.1');
	pool = new pg.Pool({
		// sslmode stripped: see stripSslMode — the ssl object below is
		// the single authoritative TLS config (SEC-02).
		connectionString: isLocal
			? connectionString
			: stripSslMode(connectionString),
		// Verified TLS (SEC-02): Neon chains to public ISRG Root X1;
		// rejectUnauthorized:true + this CA = verify-full. NEVER set
		// rejectUnauthorized:false — that was the old MITM hole.
		ssl: isLocal ? false : { rejectUnauthorized: true, ca: NEON_CA },
		max: 10,
		// SEC-04 timeouts: fail fast instead of hanging a function.
		connectionTimeoutMillis: 5_000,
		query_timeout: 10_000,
		idleTimeoutMillis: 30_000,
	});
	pool.on('error', (err) => {
		logError('[db] idle pool client error', { route: 'db.pool' }, err);
	});
	return pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
	text: string,
	params?: unknown[],
): Promise<pg.QueryResult<T>> {
	const client = getPool();
	return client.query<T>(text, params as pg.QueryConfig['values']);
}
