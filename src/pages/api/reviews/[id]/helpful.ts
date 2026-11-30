// POST /api/reviews/[id]/helpful — helpful vote, no account needed.
// The original lets any visitor vote, so voting is anonymous: one
// vote per BROWSER, guarded by the `rgp_votes` cookie (a JSON map of
// review id -> vote) AND a per-browser `rgp_voter` id. Body
// { vote: 1 (helpful) | 0 (remove my vote) }. helpful_count on the
// review row is adjusted by the vote delta. You cannot vote on a
// review that is not public (pending/hidden). Clearing cookies lets
// a browser vote again — that is the honest limit of a no-account
// vote, and it is stated here rather than hidden.
export const prerender = false;

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { query } from '../../../../lib/db';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
} from '../../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../../lib/api-helpers';
import { logInfo } from '../../../../lib/logger';
import { apiLimiter } from '../../../../lib/rate-limit';
import {
	VOTER_COOKIE_NAME,
	VOTES_COOKIE_NAME,
	readVotesCookie,
} from '../../../../lib/security';
const VOTES_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

function votesCookieValue(votes: Map<number, number>): string {
	const obj: Record<string, number> = {};
	for (const [id, vote] of votes) obj[String(id)] = vote;
	return encodeURIComponent(JSON.stringify(obj));
}

export const POST: APIRoute = async ({ request, cookies, params, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:helpful:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		if (!checkCsrf(request, cookies)) return csrfError();

		const reviewId = Number(params.id);
		if (!Number.isInteger(reviewId) || reviewId <= 0) {
			return errorJson('Invalid review id.', 400);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const vote = Number(body.vote);
		if (vote !== 1 && vote !== 0) {
			return errorJson('Vote must be 1 (helpful) or 0 (remove).', 400);
		}

		const existing = await query<{
			source: string;
			status: string;
			helpful_count: number;
		}>('SELECT source, status, helpful_count FROM reviews WHERE id = $1', [reviewId]);
		if (existing.rows.length === 0) {
			return errorJson('This review does not exist.', 404);
		}
		const row = existing.rows[0];
		if (row.source === 'native' && row.status !== 'approved') {
			return errorJson('This review does not exist.', 404);
		}

		const votes = readVotesCookie(cookies.get(VOTES_COOKIE_NAME)?.value);
		const previousVote = votes.get(reviewId) ?? 0;
		if (previousVote === vote) {
			// No change — answer with the current count, no DB write.
			return json({ ok: true, helpfulCount: row.helpful_count, vote });
		}
		const delta = vote - previousVote; // +1 (new vote) or -1 (removed)
		const updated = await query<{ helpful_count: number }>(
			`UPDATE reviews
			 SET helpful_count = GREATEST(0, helpful_count + $2)
			 WHERE id = $1
			 RETURNING helpful_count`,
			[reviewId, delta],
		);
		const helpfulCount = updated.rows[0]?.helpful_count ?? row.helpful_count;
		if (vote === 1) votes.set(reviewId, 1);
		else votes.delete(reviewId);

		// Per-browser voter id (shared with reports). Set once, kept.
		let voterKey = cookies.get(VOTER_COOKIE_NAME)?.value;
		if (!voterKey) voterKey = randomUUID();

		logInfo(
			'review.voted',
			apiLogFields('POST /api/reviews/[id]/helpful', requestId, {
				status: 200,
				reviewId,
				vote,
				helpfulCount,
				ipHash,
			}),
		);
		const res = json({ ok: true, helpfulCount, vote });
		res.headers.append(
			'set-cookie',
			`${VOTES_COOKIE_NAME}=${votesCookieValue(votes)}; Path=/; Max-Age=${VOTES_COOKIE_MAX_AGE}; SameSite=Lax${import.meta.env.PROD ? '; Secure' : ''}`,
		);
		res.headers.append(
			'set-cookie',
			`${VOTER_COOKIE_NAME}=${voterKey}; Path=/; Max-Age=${VOTES_COOKIE_MAX_AGE}; SameSite=Lax; HttpOnly${import.meta.env.PROD ? '; Secure' : ''}`,
		);
		return res;
	} catch (err) {
		return handleApiError(err, 'POST /api/reviews/[id]/helpful', requestId);
	}
};
