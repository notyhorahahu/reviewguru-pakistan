-- ReviewGuru Pakistan — 003: business images (uniqueness system).
-- Idempotent: safe to run more than once.
-- Run via the Neon SQL Editor (direct Postgres from the sandbox is
-- blocked) or psql against DATABASE_URL.
--
-- One row per business at most (business_slug UNIQUE). The UNIQUE
-- constraint on sha256 is the enforcement point for the "never reuse
-- one image across businesses" rule: the same image bytes can never
-- be assigned to two businesses, even by a buggy import. pHash is
-- stored alongside so the audit script (scripts/image-audit.mjs) can
-- also catch visually similar (resized / recompressed) copies.
-- source_type is the honesty label: a licensed stock photo is NOT a
-- photo of the business itself, and must never be presented as one.
-- See docs/image-sources.md for the fallback rule.

CREATE TABLE IF NOT EXISTS business_images (
    id SERIAL PRIMARY KEY,
    business_slug TEXT NOT NULL REFERENCES businesses (slug) ON DELETE CASCADE,
    source_url TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('licensed-photo', 'business-upload', 'placeholder')),
    sha256 TEXT NOT NULL,
    phash TEXT,
    alt_text TEXT,
    moderation_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One image per business: a business gets at most one cover row.
    UNIQUE (business_slug),
    -- The same image can never be assigned to two businesses.
    UNIQUE (sha256)
);

-- Belt-and-braces for tables created before this migration existed:
-- make the uniqueness guarantees hold even if the table pre-dates them.
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_images_business_slug
    ON business_images (business_slug);
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_images_sha256
    ON business_images (sha256);

-- Lookups the audit / moderation flows need.
CREATE INDEX IF NOT EXISTS idx_business_images_phash
    ON business_images (phash);
CREATE INDEX IF NOT EXISTS idx_business_images_moderation_status
    ON business_images (moderation_status);
CREATE INDEX IF NOT EXISTS idx_business_images_source_type
    ON business_images (source_type);
