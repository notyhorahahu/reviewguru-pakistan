// POST /api/auth/register — create an account (email + password).
// Validates input (400) -> CSRF (403) -> createUser (409 on duplicate
// email) -> email-verification token -> session cookie. Never returns
// the password hash or a stack trace. When the users table does not
// exist yet (migration 004 not applied) this answers 503, not 500.
//
// EMAIL HONESTY: no email provider exists yet, so no verification
// email is sent. The verification token IS created and stored, and
// the one-time link is returned in this response (and shown on the
// register page, clearly labelled temporary) so the user can still
// verify — once an email provider is wired, the link must arrive by
// email instead and must never be returned here. See
// docs/google-oauth-setup.md / the email-provider gap in the report.
export const prerender = false;

import type { APIRoute } from 'astro';
import {
	createEmailVerificationToken,
	createSession,
	createUser,
} from '../../../lib/auth';
import {
	checkCsrf,
	clientIpHash,
	csrfError,
	errorJson,
	getOrSetCsrfToken,
	handleApiError,
	json,
	readJsonBody,
	safeAudit,
	setSessionCookie,
} from '../../../lib/api-helpers';
import { apiLogFields, getRequestId } from '../../../lib/api-helpers';
import { logInfo, logWarn } from '../../../lib/logger';
import { apiLimiter } from '../../../lib/rate-limit';
import {
	validateDisplayName,
	validateEmail,
	validatePassword,
} from '../../../lib/validation';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
	const requestId = getRequestId(locals);
	try {
		const ipHash = clientIpHash(request);
		const limit = apiLimiter.check(`api:register:${ipHash ?? 'unknown'}`);
		if (!limit.allowed) {
			return errorJson('Too many requests. Please try again shortly.', 429);
		}
		const body = await readJsonBody(request);
		if (!body) return errorJson('Invalid request body.', 400);

		// Input validation first (an invalid email must answer 400).
		const emailCheck = validateEmail(body.email);
		if (!emailCheck.ok) return errorJson(emailCheck.errors[0], 400);
		const passwordCheck = validatePassword(body.password);
		if (!passwordCheck.ok) return errorJson(passwordCheck.errors[0], 400);
		const nameCheck = validateDisplayName(body.displayName);
		if (!nameCheck.ok) return errorJson(nameCheck.errors[0], 400);

		if (!checkCsrf(request, cookies)) return csrfError();

		const user = await createUser({
			email: String(body.email),
			password: String(body.password),
			displayName: String(body.displayName),
		});

		// Verification token is created (24h) — but no email is sent:
		// there is no email provider yet. The link is returned once,
		// labelled temporary, so the user can still verify.
		let verificationLink: string | null = null;
		try {
			const token = await createEmailVerificationToken(user.id);
			verificationLink = `/verify-email?token=${token}`;
		} catch (err) {
			logWarn(
				'auth.register_verification_token_failed',
				apiLogFields('POST /api/auth/register', requestId, {
					userId: user.id,
				}),
				err,
			);
		}

		const session = await createSession(
			user.id,
			request.headers.get('user-agent'),
			ipHash,
		);
		setSessionCookie(cookies, session.token);
		getOrSetCsrfToken(cookies);

		await safeAudit({
			actorUserId: user.id,
			action: 'auth.register',
			entityType: 'user',
			entityId: user.id,
			ipHash,
		});
		logInfo(
			'auth.registered',
			apiLogFields('POST /api/auth/register', requestId, {
				status: 201,
				userId: user.id,
				ipHash,
			}),
		);

		return json(
			{
				ok: true,
				user: {
					id: user.id,
					email: user.email,
					displayName: user.displayName,
					role: user.role,
					emailVerifiedAt: user.emailVerifiedAt,
				},
				emailSent: false,
				verificationLink,
				message:
					'Your account was created. No verification email was sent — no email service is connected yet.',
			},
			201,
		);
	} catch (err) {
		return handleApiError(err, 'POST /api/auth/register', requestId);
	}
};
