# ReviewGuru Pakistan — Google OAuth setup (Phase 4, reworked 30 Nov 2026)

**Status:** the code is FULLY implemented (`src/lib/oauth-google.ts`,
`GET /api/auth/google`, `GET /api/auth/google/callback`) — but Google
sign-in **cannot work until a Google OAuth client is created**. That is
a Google-account action by the site owner; no code change is needed
after it, only three environment variables.

Google sign-in is used for ONE thing only: posting a review. The
original ReviewGuru.lk has no login/register/admin section, and
neither does this site any more (removed 30 Nov 2026 — see
docs/removal-login-admin.md). There is no `/login` page, no account,
no session: a visitor writes a review, taps **Continue with Google
to post**, and the callback sends them straight back to the
write-review page with a signed reviewer cookie (`rgp_reviewer`).
No user row is created.

Until the OAuth client exists: the Google button is **hidden** (never
a dead button) and the write-review page says so honestly. Nothing
is faked.

## Exact steps (Google Cloud Console)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and
   sign in with the Google account that owns this project.
2. Create (or select) a project, e.g. **ReviewGuru Pakistan**.
3. Left menu → **APIs & Services → OAuth consent screen**.
   - User Type: **External**.
   - App name: `ReviewGuru Pakistan`.
   - User support email: the owner's email.
   - Developer contact information: the owner's email.
   - Save. (No scopes beyond the defaults are needed — the code
     requests `openid email profile` at sign-in time. Do NOT add
     sensitive scopes. While the app is in "Testing" mode, only
     listed test users can sign in — add the owner's accounts under
     **Audience → Test users**, or publish the app to Production
     once it is verified.)
4. Left menu → **APIs & Services → Credentials → CREATE CREDENTIALS →
   OAuth client ID**.
   - Application type: **Web application**.
   - Name: `ReviewGuru Pakistan web` (any name).
   - **Authorized redirect URIs** — add EXACTLY this one (copy it
     character for character; Google rejects anything else,
     including a trailing slash or `http:`):
     - `https://reviewguru-pakistan.vercel.app/api/auth/google/callback`
   - (For local testing, also add
     `http://localhost:4321/api/auth/google/callback` — and set
     `GOOGLE_REDIRECT_URI` to that value locally. Production must
     use the `https://reviewguru-pakistan.vercel.app/...` URI.)
   - Create. Google shows a **Client ID** and a **Client secret**.
5. Copy the two values into Vercel (never into any file, never into
   chat):
   - Vercel dashboard → ReviewGuru Pakistan project → **Settings →
     Environment Variables** → add for **Production** (and Preview
     if Preview should also offer Google sign-in):
     - `GOOGLE_CLIENT_ID` = the Client ID from step 4.
     - `GOOGLE_CLIENT_SECRET` = the Client secret from step 4.
     - `GOOGLE_REDIRECT_URI` =
       `https://reviewguru-pakistan.vercel.app/api/auth/google/callback`
   - Redeploy (or wait for the next deployment) so the new env vars
     take effect.
6. Verify: open the live site, open any business, tap **Write a
   review**, fill the form and tap **Continue with Google to post**.
   Google's account chooser appears → back to the same write-review
   page, draft intact, now showing **Posting as your name** —
   tap **Submit my review**. The review is stored pending
   moderation; no account is created anywhere.

## How the code behaves at each stage

| State | What the user sees |
|---|---|
| Any of the three env vars missing | No Google button anywhere. The write-review page says Google sign-in is not set up yet. `GET /api/auth/google` redirects back to the write-review page with `?error=google-unavailable`. |
| Env vars set, redirect URI wrong in the Console | Google shows `redirect_uri_mismatch` (a Google error page, not ours). Fix the URI in step 4 — it must match `GOOGLE_REDIRECT_URI` exactly. |
| Env vars set, consent screen in Testing, user not listed | Google shows an access error for that user. Add them under Test users or publish the app. |
| All set correctly | Full flow works: chooser → callback → signed reviewer cookie → back to the write-review page → submit. |

## Security notes

- The `state` parameter is a random token stored in a short-lived
  `httpOnly` cookie (`rgp_oauth_state`, 10 min) and validated by the
  callback — a mismatched or missing state rejects the sign-in.
- Tokens are exchanged server-to-server; the client secret never
  leaves the server. Access tokens are used once (to fetch the
  profile) and never stored.
- The reviewer cookie (`rgp_reviewer`, 7 days, httpOnly) is HMAC-signed
  with `GOOGLE_CLIENT_SECRET` — a visitor cannot forge a name or
  email. It carries only the Google-verified name + email and a
  hash of the Google id is stored with the review (migration 007's
  `reviewer_key`) so one Google identity cannot review the same
  business twice.
- If Google says the email is verified, the review is marked
  verified too (migration 007's `reviewer_email_verified`) — that is
  what the Verified badge on the review means. An unverified Google
  email is never trusted.
- To revoke: delete the OAuth client in the Console (step 4) and
  remove the three env vars in Vercel. Existing reviewer cookies
  stop working as soon as the secret changes; no sessions exist to
  clean up.
