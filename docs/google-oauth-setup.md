# ReviewGuru Pakistan — Google OAuth setup (Phase 4)

**Status:** the code is FULLY implemented (`src/lib/oauth-google.ts`,
`GET /api/auth/google`, `GET /api/auth/google/callback`) — but Google
sign-in **cannot work until a Google OAuth client is created**. That is
a Google-account action by the site owner; no code change is needed
after it, only three environment variables.

Until then: the Google buttons are **hidden** (never dead buttons) and
email + password sign-in is the only path. Nothing is faked.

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
6. Verify: open the live site, click **Sign up** — the **Continue
   with Google** button is now visible. Click it → Google's account
   chooser → back to `/account`, signed in. A Google-only account is
   created with no password (sign-in with email + password will not
   work for it, by design).

## How the code behaves at each stage

| State | What the user sees |
|---|---|
| Any of the three env vars missing | No Google button anywhere (login, register). Email + password only. `GET /api/auth/google` redirects to `/login?error=google-unavailable`. |
| Env vars set, redirect URI wrong in the Console | Google shows `redirect_uri_mismatch` (a Google error page, not ours). Fix the URI in step 4 — it must match `GOOGLE_REDIRECT_URI` exactly. |
| Env vars set, consent screen in Testing, user not listed | Google shows an access error for that user. Add them under Test users or publish the app. |
| All set correctly | Full flow works: chooser → callback → session → `/account`. |

## Security notes

- The `state` parameter is a random token stored in a short-lived
  `httpOnly` cookie (`rgp_oauth_state`, 10 min) and validated by the
  callback — a mismatched or missing state rejects the sign-in.
- Tokens are exchanged server-to-server; the client secret never
  leaves the server. Access tokens are used once (to fetch the
  profile) and never stored.
- Google-only accounts have `password_hash = NULL` and can never sign
  in with a password. If the same email later signs up with a
  password, the Google identity is linked to that account instead of
  creating a duplicate (the email is verified by Google, so linking
  is safe).
- If Google says the email is verified, the account is marked
  verified too. An unverified Google email is never trusted.
- To revoke: delete the OAuth client in the Console (step 4) and
  remove the three env vars in Vercel. Existing sessions keep working
  until they expire (7 days) — sign users out sooner by deleting
  their `sessions` rows if needed.
