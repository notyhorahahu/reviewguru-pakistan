// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';

// ReviewGuru Pakistan — same-to-same clone of ReviewGuru.lk for Pakistan.
// Same stack as Rozgar Raasta Pakistan: Astro 7 + Tailwind v4, Vercel
// free hosting, Neon Postgres free (DATABASE_URL env var). Public pages
// are server-rendered (prerender = false) so DB-backed listings appear
// at once; the sitemap integration therefore needs customPages for the
// dynamic routes (added as the build lands them).
const SITE = 'https://reviewguru-pakistan.vercel.app';

export default defineConfig({
	site: SITE,
	adapter: vercel(),
	integrations: [
		sitemap({
			filter: (page) => !page.includes('/admin'),
		}),
	],
	vite: {
		plugins: [tailwindcss()],
	},
});
