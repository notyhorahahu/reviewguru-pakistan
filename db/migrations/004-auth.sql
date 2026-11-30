-- ReviewGuru Pakistan — 004: auth backend foundation.
--
-- HOW TO APPLY (direct Postgres TCP 5432 is blocked from the sandbox,
-- so this migration is NOT applied by any script):
--   1. Open the Neon SQL Editor for the ReviewGuru project.
--   2. Paste this whole file and Run it.
--   3. Verify with: SELECT table_name FROM information_schema.tables
--      WHERE table_schema = 'public'
--      AND table_name IN ('users','sessions','email_verification_tokens',
--      'password_reset_tokens','oauth_identities','audit_logs');
--      (expect 6 rows) and: SELECT * FROM users LIMIT 0;
--   Or from a machine with psql access:
--      psql "$DATABASE_URL" -f db/migrations/004-auth.sql
--
-- IDEMPOTENT: every statement uses IF NOT EXISTS / OR REPLACE /
-- DROP TRIGGER IF EXISTS, so re-running the file is safe.
--
-- DESIGN NOTES
-- * Email is stored as TEXT, always lowercased by the application
--   (see createUser in src/lib/auth.ts). The CHECK (email = lower(email))
--   enforces that invariant at the DB level too, so a direct insert
--   with mixed case fails loudly instead of silently creating a
--   duplicate-looking account. CITEXT was deliberately NOT used: it
--   needs the citext extension and this project has never enabled it.
-- * password_hash is NULLABLE: Google-only accounts have no password.
--   A NULL hash can never verify (see verifyPassword).
-- * Sessions store ONLY the SHA-256 hash of the token. The raw token
--   is returned once to the caller (who sets the cookie) and is never
--   stored, logged, or written to audit_logs.
-- * ip_hash is a SHA-256 hash of the IP, never the raw IP.
-- * NO single-admin rule here: RBAC has an 'admin' role and ReviewGuru
--   may have more than one admin. (The one-admin rule was Rozgar's,
--   not ReviewGuru's — do not add it.)
-- * Expired sessions / tokens are NOT auto-deleted by this migration;
--   a cleanup job (Phase 9/ops) should DELETE rows past expires_at.
-- * audit_logs.actor_user_id is NULL for anonymous/system actions and
--   is SET NULL (not cascaded away) if the actor user is deleted, so
--   the log row survives.

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    password_hash TEXT,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer'
        CHECK (role IN ('customer', 'business_owner', 'moderator', 'admin')),
    email_verified_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT true,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0
        CHECK (failed_login_attempts >= 0),
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (email),
    -- Email must already be lowercased (the app lowercases on write).
    CHECK (email = lower(email)),
    CHECK (char_length(email) <= 254),
    CHECK (password_hash IS NULL OR char_length(password_hash) > 0)
);

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_agent TEXT,
    ip_hash TEXT,
    UNIQUE (token_hash)
);
-- Session lookup by token hash + expiry (the hot path on every authed request).
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash_expires_at
    ON sessions (token_hash, expires_at);
-- "Log out everywhere" + per-user session listing.
CREATE INDEX IF NOT EXISTS idx_sessions_user_id
    ON sessions (user_id);
-- Expiry cleanup sweep.
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
    ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (token_hash)
);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_token_hash
    ON email_verification_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id
    ON email_verification_tokens (user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (token_hash)
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token_hash
    ON password_reset_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id
    ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS oauth_identities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('google')),
    provider_user_id TEXT NOT NULL,
    provider_email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_identities_user_id
    ON oauth_identities (user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    details JSONB,
    ip_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
    ON audit_logs (actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
    ON audit_logs (action, created_at);

-- Keep users.updated_at fresh on every UPDATE (failed-login counter
-- bumps, role changes, verification, etc.).
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
