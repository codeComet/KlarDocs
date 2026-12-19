# KlarDocs — Project Outline

## Purpose

KlarDocs helps anyone understand official paperwork from any country, in any language, and act before important dates. It explains documents in plain English, identifies dated actions and expiry dates, and keeps a local dashboard of documents and next steps.

## Audience and scope

- Primary users worldwide: expats, international students, immigrants and remote workers dealing with documents in a language they don't read well.
- Interface language: English. Original-language titles stay visible as reference.
- Multi-user: open sign-up with username + password. No authority submissions, payments, or chat assistant.
- Accounts: username + email (one account per email, stored in plain text for verification and resets). Sign-up sends a confirmation link (24 h); unconfirmed accounts and their email claim expire after 24 h and cannot sign in.
- Encryption: documents, source images and settings (including the user's AI key) are encrypted client-side with a random AES-GCM data key. The data key is wrapped by a key derived from the password (PBKDF2-SHA256, 600k rounds, salt = username; the derivation also yields an auth key the server stores only as a scrypt hash). A second copy is sealed on the server with `ESCROW_SECRET` (AES-256-GCM) for email resets, so the operator could technically decrypt data; `public/privacy.html` discloses this.
- Forgot password: the user enters their email and gets a 1 h single-use link (`/?reset=token`). The page fetches the escrowed data key, re-wraps it under the new password, and signs in. Documents survive, and other devices are signed out. The answer is the same whether or not the email exists.
- Bring your own key: each user picks OpenAI, Google Gemini or Anthropic Claude in Settings and pastes their own key (help text links to each provider's key page). Uploaded images and the key pass through `/api/scan` to the provider and OCR, and are never stored or logged.

## Main flows

### Scan a document

1. User selects or takes an image.
2. Browser resizes it to at most 1400 pixels on the long side and encodes JPEG.
3. Browser posts the image to `POST /api/scan`.
4. The scan endpoint (`scan.js`; Vite middleware in dev, `api/scan.js` on Vercel) sends the image to the user's chosen provider with the user's own key (`MODELS` in `scan.js`: `gpt-4o-mini`, `gemini-3.5-flash-lite`, `claude-opus-5-5`). Provider errors map to plain messages (bad key, rate limit/credit, timeout) and never to our own 401.
5. The model returns document fields plus exact printed text for the title, issuer and checklist heading/last item. In parallel, local Tesseract OCR (`tesseract.js`, German data bundled in `node_modules`, runs on the scan server rather than a third-party service) reads word and line positions. `evidence.js` places boxes on OCR words matching each date (every occurrence, including stamps) and lines matching the quoted text. The model never supplies coordinates.
6. An address registration certificate (Meldezettel, Anmeldung, 住民票 …) is forced to have no expiry or action deadline. “Report a move within three days” is conditional guidance, not a document due date.
7. Review screen shows summary/action, editable fields, source image, highlight boxes, and a “What to prepare” list when required documents exist.
8. For scans and samples, a date field appears only when that date was found; otherwise the review says “No dates were found on this document” (or names the missing one) and offers “+ Add an expiry date” / “+ Add an action deadline”. Manual entry shows expiry and offers the deadline button.
   Cards show only the date tiles that exist, or “No dates on this document”.
9. Expiry field is labeled “Expiry date — valid through.” Help text defines it as the last day the document or cover remains valid; leave blank when no expiry is stated.
10. Nothing saves until user selects “Save document.” Save encrypts metadata and evidence boxes (one record) and the compressed source image (separate record, fetched lazily for previews) and uploads them via `/api/docs`.
11. When action deadline or expiry exists, the app asks whether to download a calendar reminder. No reminder is made unless user selects a reminder option.
12. Errors and timeouts show an actionable message, not a blank screen.

### Preview saved source

- Scanned document cards show “Preview highlighted document” when a source image was saved.
- The preview opens the locally saved source with OCR-placed evidence boxes, colour-coded by field (expiry dashed red, action deadline thick solid blue, title slate, issuer green, checklist amber) with a legend below the image; hovering a box shows its name. Labels are not drawn on the image so they never cover the highlighted text.
- Evidence can cover title, issuer, dates, and the original checklist section (`required_documents`). Date boxes should include repeated occurrences such as validity stamps.
- Box positions come from OCR, so they are pixel-accurate when OCR reads the text. Text OCR misses (e.g. light text on coloured headers, handwriting, dates written as words like “14. April 2027”) gets no box.

### Account (Settings → Account)

- Change password: asks for the current password. The browser re-wraps the same data key under the new password, so documents stay readable. Every other device is signed out.
- Delete account: asks for the current password and an explicit checkbox. Erases the user record, email claim, every document, every image and the saved settings (API key), then signs out. The username and email become free again.
- Sessions carry a per-account `sid` stored in the user record. A password change or reset rotates it, and deletion removes it, so old cookies stop working immediately (also on a re-registered username).

### Feedback

Masthead “Feedback” opens a form (5–5,000 characters, signed-in users only, 5 per hour). `api/feedback.js` emails it via Resend to `FEEDBACK_TO` (default hello@devbishal.com), with the subject “KlarDocs feedback from <username>” and the user's account email as reply-to.

### Built-in samples

Five fictional sample records from different countries: residence permit (Germany), health insurance (France), enrolment and tuition (Netherlands), certificate of residence (Japan), tax reminder (Spain). Sample buttons open the same review screen; “Load all 5 samples” adds samples while keeping user-saved documents. Samples work without an AI key.

The sample section sits after saved document categories. First sample is visually emphasized. Samples work without an API key.

### Manual entry

Manual entry uses the review form. User can optionally reveal an action-deadline field. Save and reminder behavior matches scan review.

## Data model

Saved document records include:

- `id`: local record identifier.
- `title` / `title_en`, `de` / `title_de` (title in the document's original language; the name is historical).
- `document_type`: residence permit, visa, enrolment, employment, insurance, address registration, rental, tax, passport, bank, or other.
- `issuer`, `category`.
- `issue_date`, `expiry` / `expiry_date`, `deadline` / `action_deadline` as ISO `YYYY-MM-DD` strings or empty/null.
- `action` / `action_en`, `summary_en`, `required` / `required_documents`, `confidence`.
- `sourceImage`: resized JPEG data URL for scanned documents.
- `done`: optional array of indexes into `required` the user has ticked; drives the checklist progress bar.
- `evidence_boxes`: optional array of `{field,label,x,y,width,height}` with normalized 0–1000 coordinates.
- Optional sample marker.

Persistence: Upstash Redis. `user:<name>` holds email, verified flag, the scrypt hash of the auth key, the password-wrapped data key, the escrowed data key and the session id; `email:<address>` → username; `token:verify|reset:<sha256>` → username (24 h / 1 h); `docs:<name>` is a hash of id → ciphertext (id `settings` holds encrypted settings); `img:<name>:<id>` holds the encrypted source image. Limits: 500 documents, 100 KB per record, 3 MB per image. The browser keeps the encryption key in `localStorage.kd_key` until sign-out so reloads don't ask for the password. Rate limits: 5 sign-ups/hour and 20 logins/15 min per IP, 50 logins/hour per user, 10 reset requests/hour per IP and 3 per email, 30 link uses/hour per IP, 3 confirmation resends/hour per user, 60 scans/hour per user.

## Dashboard behavior

- “Next up” panel appears near the top and shows nearest dated items, sorted by action deadline and then expiry fallback.
- Panel displays up to four dates and highlights the next date.
- Countdown colors: red when overdue or due within 14 days; amber within 60 days; green after 60 days. No-date records show “No deadline.”
- Category groups: Identity & Residence, Education, Work, Insurance, Housing, Money, Other (older records saved as University load as Education).
- Empty category headings are hidden. Search and category chips filter displayed records.
- Each card shows title, German title, issuer, expiry, action deadline, countdown, action, required checklist, optional source preview, calendar download when dated, and delete action.
- Sample buttons are placed below document lists to keep the overview focused on saved documents.

## Calendar reminders

- Reminder prompt appears only for saved records with an action deadline or expiry date.
- Choices: 7 days before, 1 day before, or on the date; user can decline.
- Downloaded `.ics` includes title, action, checklist, original due date, and an alarm.
- Event starts at 09:00 floating local time (the user's own zone), 30 minutes long, CRLF lines, escaped text, `DTSTAMP` included.

## Visual system

- Campus archive direction: plum masthead, gold highlight, coral scan action, pale lilac canvas, paper-white surfaces.
- Hero row: “Next up” panel (stats, featured next date, three following dates) beside a coral “Scan a document” card; on narrow screens the scan card comes first.
- Document cards show a colored top border matching the countdown, date tiles, and a collapsible “What to prepare” checklist. Category groups flow as columns.
- First sample has hero treatment. Modals close with Escape or backdrop click.
- Responsive mobile layout, visible keyboard focus, and reduced-motion support.
- Avoid external fonts, CDNs, and remote assets.

## Technical structure

- `src.jsx`: React app, samples, dashboard, scan/manual review, source previews, local storage.
- `lib.js`: pure helpers — record normalization, countdowns, ICS text. Tested by `lib.test.js` (`npm test`).
- `style.css`: responsive layout and visual system.
- `scan.js`: scan logic (provider read + local OCR), used by `vite.config.js` (dev middleware) and `api/scan.js` (Vercel function; `vercel.json` bundles OCR data).
- `evidence.js`: matches extracted dates/text to OCR positions to build evidence boxes.
- `index.html`: client entry point.
- `vault.js`: browser-side key derivation and AES-GCM encryption (tested by `vault.test.js`).
- `auth.js`, `db.js`, `mail.js`: accounts, email tokens, key escrow, signed session cookie, rate limits, Upstash REST client, Resend mailer.
- `public/privacy.html`: privacy policy (operator: Redwan Alam Bishal, contact hello@devbishal.com).
- `api/session.js`, `api/docs.js`, `api/scan.js`, `api/feedback.js`: endpoints (tested by `api.test.js` against an in-memory Redis).
- `.env.example`: env template (`AUTH_SECRET`, Upstash URL/token). `.env` is ignored by Git.

## Setup

```sh
npm install
vercel env pull .env.local   # or: cp .env.example .env and fill it in
npm run dev
```

Open the local URL printed by Vite (default `http://127.0.0.1:5173/`). Restart Vite after changing `.env`. Never commit `.env` or `.env.local`.

## Known limits

- Live vision requires network access, a valid key, and model availability.
- Vision summaries and classifications can be wrong. Users must review details before saving.
- Highlights only appear where OCR finds the matching text; a checklist box needs both its heading and last item found.
- Changing the account email is not built yet. Emails only reach other people once `EMAIL_FROM` uses a domain verified in Resend.
- If an upload fails, the app shows an error and keeps the review open instead of losing the record.
- Sample previews are rendered HTML, not original scans.
- No formal accessibility audit or external security audit. Deployed on Vercel at https://klardocs-omega.vercel.app.

- OCR highlights use Tesseract's German model, which reads Latin-script documents (English, Spanish, French, …) well enough to place boxes. Other scripts (Arabic, Cyrillic, CJK) get no boxes, but the AI explanation still works.
