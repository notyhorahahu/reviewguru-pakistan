# Image audit report — ReviewGuru Pakistan

Generated: 2026-11-30 — `node scripts/image-audit.mjs`

## Summary

| Check | Count |
| --- | ---: |
| Categories in taxonomy | 16 |
| Category covers in CATEGORY_COVERS | 16 |
| Businesses in seed | 23090 |
| Businesses with a coverImage | 21 |
| Image files under public/images/ | 37 |
| Source records in docs/image-manifest.json | 37 |
| Errors | 0 |
| Warnings | 0 |

Verdict: **PASS** — no duplicates, no similar pairs, no missing files, no wrong-category assignments.

## Errors

- None.

## Warnings

- None.

## Notes

- Exact duplicates are caught by SHA-256; visually similar images by pHash Hamming distance <= 8 (9–12 = human review).
- Every photo is a *representative* licensed photo for its category / business type — none is a photo of the named business itself. See docs/image-sources.md.
- Fallback: no photo → category cover; no category cover → clean icon + colour placeholder. Never another business’s photo.
