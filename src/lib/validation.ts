// ReviewGuru Pakistan — shared input validation.
// Pure functions only: no imports, no DB, no I/O. Every validator
// returns { ok, errors } so API routes can return the errors verbatim
// (or map them) without throwing. Unit-tested in scripts/test-auth.mjs.

export interface ValidationResult {
	ok: boolean;
	errors: string[];
}

function fail(...errors: string[]): ValidationResult {
	return { ok: false, errors };
}

function pass(): ValidationResult {
	return { ok: true, errors: [] };
}

/** Email: required, ≤254 chars, basic local@domain.tld shape. */
export function validateEmail(email: unknown): ValidationResult {
	if (typeof email !== 'string') return fail('Email is required.');
	const value = email.trim();
	if (!value) return fail('Email is required.');
	if (value.length > 254) return fail('Email is too long.');
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
		return fail('Enter a valid email address.');
	}
	return pass();
}

/**
 * Password: 8–128 chars, at least one letter and one number.
 * (Strength beyond this — e.g. breached-password screening — is a
 * Phase 9 / later concern, not a launch blocker.)
 */
export function validatePassword(password: unknown): ValidationResult {
	if (typeof password !== 'string' || password.length === 0) {
		return fail('Password is required.');
	}
	const errors: string[] = [];
	if (password.length < 8) {
		errors.push('Password must be at least 8 characters.');
	}
	if (password.length > 128) {
		errors.push('Password must be at most 128 characters.');
	}
	if (!/[A-Za-z]/.test(password)) {
		errors.push('Password must include at least one letter.');
	}
	if (!/[0-9]/.test(password)) {
		errors.push('Password must include at least one number.');
	}
	return errors.length > 0 ? { ok: false, errors } : pass();
}

/** Display name: 2–80 chars after trimming, no control characters. */
export function validateDisplayName(name: unknown): ValidationResult {
	if (typeof name !== 'string') return fail('Name is required.');
	const value = name.trim();
	if (value.length < 2) {
		return fail('Name must be at least 2 characters.');
	}
	if (value.length > 80) {
		return fail('Name must be at most 80 characters.');
	}
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(value)) {
		return fail('Name contains invalid characters.');
	}
	return pass();
}

/**
 * Review title: optional. Empty / missing is fine (reviews may be
 * untitled); a provided title must be a string of at most 120 chars.
 */
export function validateReviewTitle(title: unknown): ValidationResult {
	if (title === null || title === undefined || title === '') return pass();
	if (typeof title !== 'string') {
		return fail('Review title must be text.');
	}
	if (title.trim().length === 0) return pass();
	if (title.trim().length > 120) {
		return fail('Review title must be at most 120 characters.');
	}
	return pass();
}

/**
 * Review body: required, 40–5000 chars after trimming.
 * The 40-char minimum matches the published content policy
 * (src/pages/content-policy.astro).
 */
export function validateReviewBody(body: unknown): ValidationResult {
	if (typeof body !== 'string' || body.trim().length === 0) {
		return fail('Review text is required.');
	}
	const value = body.trim();
	if (value.length < 40) {
		return fail('Review text must be at least 40 characters.');
	}
	if (value.length > 5000) {
		return fail('Review text must be at most 5000 characters.');
	}
	return pass();
}

/**
 * URL slug: lowercase letters, digits, single hyphens between segments.
 * e.g. "monal-restaurant-islamabad". No leading/trailing hyphen.
 */
export function validateSlug(slug: unknown): ValidationResult {
	if (typeof slug !== 'string' || slug.length === 0) {
		return fail('Slug is required.');
	}
	if (slug.length > 200) {
		return fail('Slug must be at most 200 characters.');
	}
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
		return fail(
			'Slug may only contain lowercase letters, numbers and hyphens.',
		);
	}
	return pass();
}

export interface PaginationResult extends ValidationResult {
	page: number;
	pageSize: number;
}

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

/**
 * Pagination params: never throws, never returns an unusable value.
 * Invalid / missing input falls back to the safe default AND reports
 * ok: false with the reason(s), so the caller can decide whether to
 * surface the error or silently use the defaults.
 */
export function validatePagination(
	page: unknown,
	pageSize: unknown,
	maxPageSize = 50,
): PaginationResult {
	const errors: string[] = [];
	let parsedPage = DEFAULT_PAGE;
	let parsedPageSize = DEFAULT_PAGE_SIZE;

	if (page === null || page === undefined || page === '') {
		parsedPage = DEFAULT_PAGE;
	} else {
		const n = typeof page === 'string' ? Number(page) : page;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
			errors.push('Page must be a whole number of 1 or more.');
			parsedPage = DEFAULT_PAGE;
		} else {
			parsedPage = n;
		}
	}

	if (pageSize === null || pageSize === undefined || pageSize === '') {
		parsedPageSize = DEFAULT_PAGE_SIZE;
	} else {
		const n = typeof pageSize === 'string' ? Number(pageSize) : pageSize;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
			errors.push('Page size must be a whole number of 1 or more.');
			parsedPageSize = DEFAULT_PAGE_SIZE;
		} else if (n > maxPageSize) {
			errors.push(`Page size must be at most ${maxPageSize}.`);
			parsedPageSize = maxPageSize;
		} else {
			parsedPageSize = n;
		}
	}

	return {
		ok: errors.length === 0,
		errors,
		page: parsedPage,
		pageSize: parsedPageSize,
	};
}
