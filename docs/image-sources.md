# Image sources — ReviewGuru Pakistan

Category cover photos used on the data pages (homepage best-of cards,
best-of list banners, category × city browse banners). One real,
freely licensed photo per launch category — never AI-generated, never a
fake storefront. Files live in `public/images/categories/`.

Businesses themselves have no cover photos in the seed data
(`coverImage` is null for every listing), so no per-business photo is
invented. These generic category photos are used only where the page is
about the category, never presented as a photo of a specific business.
`BusinessCard` still renders its coloured placeholder (component owned
by another agent — see the build report).

All photos are served from Unsplash's CDN under the Unsplash License
(free to use, no attribution required). The photographer is not
recorded by the CDN URL, so the source URL is recorded instead.

| Category | File | Size | Source URL |
| --- | --- | --- | --- |
| Restaurants | `restaurants.jpg` | 1200×800, 242 KB | https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=80 |
| Cafés | `cafes.jpg` | 1200×823, 243 KB | https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1200&q=80 |
| Hotels | `hotels.jpg` | 1200×800, 238 KB | https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=1200&q=80 |
| Beauty & Spa | `beauty-spa.jpg` | 1200×800, 110 KB | https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=1200&q=80 |
| Shopping | `shopping.jpg` | 1200×801, 189 KB | https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1200&q=80 |
| Health & Medical | `health-medical.jpg` | 1200×800, 92 KB | https://images.unsplash.com/photo-1576091160550-2173dba999ef?auto=format&fit=crop&w=1200&q=80 |
| Education | `education.jpg` | 1200×847, 80 KB | https://images.unsplash.com/photo-1503676260728-1c00da094a0b?auto=format&fit=crop&w=1200&q=80 |
| Services | `services.jpg` | 1200×801, 115 KB | https://images.unsplash.com/photo-1521791136064-7986c2920216?auto=format&fit=crop&w=1200&q=80 |

## Verification (30 Nov 2026)

- Every file checked with `file`: all 8 are real progressive JPEGs
  (JFIF standard 1.02), 1200 px wide, 80–243 KB.
- Two least-certain subjects visually checked: `education.jpg` shows
  books, an apple and ABC blocks; `services.jpg` shows a business
  handshake. Both match their category.
- One download failed and was replaced, not kept: the first education
  URL (`photo-1523050854058-8df90110c9f1`) returned a 404 HTML page, so
  it was deleted and replaced with the URL above.
- No hotlinks anywhere: the files are downloaded into `public/` and
  served from the site itself.

## Licence note

Unsplash License: free to use for commercial and non-commercial
purposes without permission or attribution. If a photo is ever replaced
with a Pexels or Flickr image, record the photographer and licence here
the same way.
