// POST /api/auth/forgot-password — request a password-reset link.
// Always answers the same success message whether or not an account
// exists for the email (no account enumeration). A 1-hour reset token
// IS created for a real account — but no email is sent, because no
// email provider exists yet. The token is NOT returned here: returning
// it to an anonymous caller would let anyone take over the account.
// Honest message instead; see docs for the email-provider gap.
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	createPasswordResetToken,
	getUserByEmail,
	hashToken,
} from '../../../lib/auth';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import { validateEmail } from '../../../lib/validation';

const SAME_MESSAGE =
	'If an account exists for that email, a password-reset link was created. ' +
	'No email service is connected yet, so no email was sent — the link cannot reach your inbox until email sending is set up.';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:forgot:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);
		const emailCheck = validateEmail(body.email);
		if (!emailCheck.ok) return errorJson(emailCheck.errors[0], 400);
		if (!checkCsrf(request, cookies)) return csrfError();

		const email = String(body.email).trim().toLowerCase();
		const user = await getUserByEmail(email);
		if (user) {
			try {
				await createPasswordResetToken(user.id);
			} catch (err) {
				logWarn(
					'auth.password_reset_token_failed',
					apiLogFields('POST /api/auth/forgot-password', requestId, {
						userId: user.id,
					}),
					err,
				);
			}
			await safeAudit({
				actorUserId: user.id,
				action: 'auth.password_reset_requested',
				entityType: 'user',
				entityId: user.id,
				ipHash,
			});
		}
		// Same answer whether or not the account exists (no enumeration).
		// The log line carries only the email hash, never the raw email.
		logInfo(
			'auth.password_reset_requested',
			apiLogFields('POST /api/auth/forgot-password', requestId, {
				status: 200,
				emailHash: hashToken(email),
				userId: user?.id ?? null,
				ipHash,
			}),
		);
		return json({ ok: true, emailSent: false, message: SAME_MESSAGE });
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/forgot-password', requestId);
	}
};
