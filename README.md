# KlarDocs

**Live:** https://klardocs-omega.vercel.app

KlarDocs helps international students in Austria make sense of German paperwork. Snap a photo of a residence permit, enrolment letter, insurance notice, Meldezettel or rental contract and KlarDocs:

- translates it into plain English,
- pulls out the expiry date and any action deadline,
- lists what you need to prepare,
- highlights where each fact appears on the original document,
- keeps everything on a dashboard with countdowns, and
- lets you download a calendar reminder (`.ics`).

## Your data stays yours

- **End-to-end encrypted.** Your password never leaves the browser. It is turned (PBKDF2, 600k rounds) into a login key and a separate encryption key. Every document, scanned image and API key is encrypted with AES-GCM in your browser before it is uploaded, so the server stores only ciphertext it cannot read.
- **Change password or delete your account** under Settings → Account. Both ask for your current password. Changing it signs out your other devices; deleting erases every document permanently.
- **Your history follows you.** Sign in on any device and your documents are decrypted there.
- **Forgot password? Use your recovery code.** At sign-up you get a one-time recovery code (copy or download it). On the sign-in page, "Forgot password?" takes the code and a new password, and your documents stay intact. Documents are encrypted with a random data key stored twice: wrapped by your password and wrapped by the recovery code. A reset re-wraps that key under the new password. Lose both the password and the code, and nobody, including the server, can decrypt the documents.
- **Bring your own AI key.** Scanning uses your own OpenAI, Google Gemini or Anthropic Claude API key, which you add in Settings. Where to get one:
  - OpenAI: https://platform.openai.com/api-keys
  - Google Gemini (has a free tier): https://aistudio.google.com/apikey
  - Anthropic Claude: https://platform.claude.com/settings/keys

  During a scan the image and key pass through the server to your provider and to OCR. Neither is stored or logged.

## How a scan works

1. The browser shrinks the photo (1400 px max, JPEG) and posts it with your chosen provider and key to `POST /api/scan`.
2. The server asks your provider's vision model for structured fields and translations.
3. At the same time, Tesseract.js (German) runs OCR to find the matching text on the page and places the highlight boxes.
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

Deploys to Vercel as-is. The project needs `AUTH_SECRET` plus an Upstash Redis store connected to it (`KV_REST_API_URL`/`KV_REST_API_TOKEN`).

See [project.md](project.md) for the full product and design spec.
