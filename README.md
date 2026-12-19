# KlarDocs

**Live:** https://klardocs-omega.vercel.app

KlarDocs helps anyone dealing with official paperwork in a language they don't read well: expats, international students, immigrants, remote workers. Snap a photo of any official document from any country (a residence permit, tax letter, insurance notice, lease, university or employment letter) and KlarDocs:

- translates it into plain English,
- pulls out the expiry date and any action deadline,
- lists what you need to prepare,
- highlights where each fact appears on the original document,
- keeps everything on a dashboard with countdowns, and
- lets you download a calendar reminder (`.ics`).

## Your data

- **Accounts:** a username plus an email (one account per email), confirmed by a link before first sign-in.
- **Encrypted documents:** your password never leaves the browser. It is turned (PBKDF2, 600k rounds) into a login key, and documents, scanned images and your AI key are encrypted with AES-GCM in the browser before upload.
- **Forgot password:** a reset link goes to your email. Your documents stay intact because the server keeps a copy of your encryption key, sealed with a separate server secret, and uses it only to finish a reset. This also means the operator could technically decrypt documents; the [privacy policy](public/privacy.html) says so plainly.
- **Feedback:** the header's Feedback button emails your message to the operator; replies go to your account email.
- **Settings → Account:** change password (signs out other devices) or delete the account (erases everything, frees the email).
- **Bring your own AI key.** Scanning uses your own OpenAI, Google Gemini or Anthropic Claude API key, which you add in Settings. Where to get one:
  - OpenAI: https://platform.openai.com/api-keys
  - Google Gemini (has a free tier): https://aistudio.google.com/apikey
  - Anthropic Claude: https://platform.claude.com/settings/keys

  During a scan the image and key pass through the server to your provider and to OCR. Neither is stored or logged.

## How a scan works

1. The browser shrinks the photo (1400 px max, JPEG) and posts it with your chosen provider and key to `POST /api/scan`.
2. The server asks your provider's vision model for structured fields and translations.
3. At the same time, Tesseract.js runs OCR to find the matching text on the page and places the highlight boxes. Highlights work for Latin-script documents; for other scripts the explanation still works, but without boxes.
4. You review and edit the result. On save it is encrypted and stored in your account.

## Stack

- React + Vite frontend; `vault.js` holds the browser-side encryption.
- Node endpoints in `api/`: `session.js` (sign-up/sign-in, signed HttpOnly cookie), `docs.js` (encrypted document storage) and `scan.js`. They run as Vercel functions in production and as Vite middleware in dev.
- Upstash Redis (via the Vercel Marketplace) stores accounts (scrypt-hashed login keys) and ciphertext. Sign-ups, logins and scans are rate limited.

## Run locally

```sh
npm install
vercel link && vercel env pull .env.local   # or copy .env.example to .env and fill it in
npm run dev
npm test
```

## Deploy

Deploys to Vercel as-is. The project needs:

- `AUTH_SECRET`, which signs session cookies.
- `ESCROW_SECRET`, which seals the reset copy of each user's key. Never rotate it, or email resets break.
- `APP_URL`, the public URL used in email links.
- An Upstash Redis store (`KV_REST_API_URL`, `KV_REST_API_TOKEN`).
- Resend (`RESEND_API_KEY`, `RESEND_EMAIL_DOMAIN`), connected through the Vercel integration. Mail is sent from `noreply@<that domain>`.

See [project.md](project.md) for the full product and design spec.
