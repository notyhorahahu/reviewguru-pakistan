# Image audit report — ReviewGuru Pakistan

Generated: 2026-12-02 — `node scripts/image-audit.mjs`

## Summary

| Check | Count |
| --- | ---: |
| Categories in taxonomy | 16 |
| Category covers in CATEGORY_COVERS | 16 |
| Businesses in seed | 23090 |
| Businesses with a coverImage | 23 |
| Image files under public/images/ | 37 |
| Source records in docs/image-manifest.json | 37 |
| Errors | 0 |
| Warnings | 2 |

Verdict: **PASS** — no duplicates, no similar pairs, no missing files, no wrong-category assignments.

## Errors

- None.

## Warnings

- SAME-BRAND-SHARE /images/businesses/monal-restaurant-islamabad.jpg shared by 'monal-restaurant-islamabad' and 'monal-rawalpindi' (brand 'monal') — allowed, same brand
- SAME-BRAND-SHARE /images/businesses/monal-restaurant-islamabad.jpg shared by 'monal-restaurant-islamabad' and 'monal-islamabad' (brand 'monal') — allowed, same brand

## Notes

- Exact duplicates are caught by SHA-256; visually similar images by pHash Hamming distance <= 8 (9–12 = human review).
- Same-brand exception: locations of one brand may share the brand's flagship photo (same normalized brand name — see brandName() in scripts/image-audit.mjs). Different brands sharing a cover is still an error.
- Every photo is a *representative* licensed photo for its category / business type — none is a photo of the named business itself. See docs/image-sources.md.
- Fallback: no photo → category cover; no category cover → clean icon + colour placeholder. Never another business’s photo.
