// Reviews RSS — the latest reviews on ranked businesses, as RSS 2.0.
// Reviews are collected from the ranked best-of lists (the only
// businesses with enough reviews to rank), newest first, max 20.
// Nothing is invented: an empty feed is served when there are no
// reviews at all.
import { getBestOf } from '../lib/content';
import { getBestListSummaries } from '../lib/site';

export const prerender = false;

const SITE = 'https://reviewguru-pakistan.vercel.app';

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

export async function GET() {
	const summaries = await getBestListSummaries();
	const items: Array<{
		businessName: string;
		businessSlug: string;
		cityName: string;
		reviewerName: string;
		rating: number;
		title: string | null;
		body: string;
		createdAt: string;
	}> = [];

	for (const s of summaries) {
		const ranked = await getBestOf(s.category, s.city, 15);
		for (const b of ranked) {
			for (const r of b.reviews) {
				items.push({
					businessName: b.name,
					businessSlug: b.slug,
					cityName: b.cityName,
					reviewerName: r.reviewerName,
					rating: r.rating,
					title: r.title,
					body: r.body,
					createdAt: r.createdAt,
				});
			}
		}
	}

	items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const latest = items.slice(0, 20);

	const xmlItems = latest
		.map((item) => {
			const title = `${item.rating}★ review of ${item.businessName} by ${item.reviewerName}`;
			const description = item.title
				? `${item.title} — ${item.body}`
				: item.body;
			return [
				'\t\t<item>',
				`\t\t\t<title>${escapeXml(title)}</title>`,
				`\t\t\t<link>${SITE}/biz/${escapeXml(item.businessSlug)}</link>`,
				`\t\t\t<guid isPermaLink="true">${SITE}/biz/${escapeXml(item.businessSlug)}#review-${escapeXml(item.createdAt)}</guid>`,
				`\t\t\t<pubDate>${new Date(`${item.createdAt}T00:00:00Z`).toUTCString()}</pubDate>`,
				`\t\t\t<description>${escapeXml(description)}</description>`,
				'\t\t</item>',
			].join('\n');
		})
		.join('\n');

	const xml = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0">',
		'\t<channel>',
		`\t\t<title>ReviewGuru Pakistan — Latest reviews</title>`,
		`\t\t<link>${SITE}</link>`,
		'\t\t<description>Latest reviews of ranked businesses in Pakistan.</description>',
		`\t\t<language>en</language>`,
		xmlItems,
		'\t</channel>',
		'</rss>',
		'',
	].join('\n');

	return new Response(xml, {
		headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' },
	});
}
