# KlarDocs — Project Outline

## Purpose

KlarDocs helps international students in Linz understand Austrian paperwork and act before important dates. It translates German student documents into English, identifies dated actions and expiry dates, and keeps a local dashboard of documents and next steps.

## Audience and scope

- Primary user: international student at JKU Linz.
- Interface language: English. German titles stay visible as reference.
- Local, single-user demo. No login, database, cloud document storage, authority submissions, payments, or chat assistant.
- Privacy note shown in app: “Demo mode: sample documents only. Do not upload a real passport or residence permit.”
- Uploaded images are sent to OpenAI for vision processing. Saved, resized source previews stay in this browser’s local storage; KlarDocs has no image server storage.

## Main flows

### Scan a document

1. User selects or takes an image.
2. Browser resizes it to at most 1400 pixels on the long side and encodes JPEG.
3. Browser posts the image to `POST /api/scan`.
4. The scan endpoint (`scan.js`; Vite middleware in dev, `api/scan.js` on Vercel) sends image to OpenAI vision (`gpt-4o-mini`) with server-side `OPENAI_API_KEY`.
5. The model returns document fields plus exact printed text for the title, issuer and checklist heading/last item. In parallel, local Tesseract OCR (`tesseract.js`, German data bundled in `node_modules`, runs on the scan server rather than a third-party service) reads word and line positions. `evidence.js` places boxes on OCR words matching each date (every occurrence, including stamps) and lines matching the quoted text. The model never supplies coordinates.
6. A Meldezettel is forced to have no expiry or action deadline. “Report a move within three days” is conditional guidance, not a document due date.
7. Review screen shows summary/action, editable fields, source image, highlight boxes, and a “What to prepare” list when required documents exist.
8. For scans and samples, a date field appears only when that date was found; otherwise the review says “No dates were found on this document” (or names the missing one) and offers “+ Add an expiry date” / “+ Add an action deadline”. Manual entry shows expiry and offers the deadline button.
   Cards show only the date tiles that exist, or “No dates on this document”.
9. Expiry field is labeled “Expiry date — valid through.” Help text defines it as the last day the document or cover remains valid; leave blank when no expiry is stated.
10. Nothing saves until user selects “Save document.” Save stores metadata, compressed source image, and evidence boxes in `localStorage`.
11. When action deadline or expiry exists, the app asks whether to download a calendar reminder. No reminder is made unless user selects a reminder option.
12. Errors and timeouts show an actionable message, not a blank screen.

### Preview saved source

- Scanned document cards show “Preview highlighted document” when a source image was saved.
- The preview opens the locally saved source with OCR-placed evidence boxes, colour-coded by field (expiry dashed red, action deadline thick solid blue, title slate, issuer green, checklist amber) with a legend below the image; hovering a box shows its name. Labels are not drawn on the image so they never cover the highlighted text.
- Evidence can cover title, issuer, dates, and the original checklist section (`required_documents`). Date boxes should include repeated occurrences such as validity stamps.
- Box positions come from OCR, so they are pixel-accurate when OCR reads the text. Text OCR misses (e.g. light text on coloured headers, handwriting, dates written as words like “14. April 2027”) gets no box.

### Built-in samples

Five fictional sample records cover residence permit, insurance, enrolment, Meldezettel, and rental contract. Sample buttons open the same review screen; “Load all 5 samples” adds samples while keeping user-saved documents; “Reset demo” (after confirmation) clears `docs` from local storage.

The sample section sits after saved document categories. First sample is visually emphasized. Samples work without an API key.

### Manual entry

Manual entry uses the review form. User can optionally reveal an action-deadline field. Save and reminder behavior matches scan review.

## Data model

Saved document records include:

- `id`: local record identifier.
- `title` / `title_en`, `title_de`.
- `document_type`: residence permit, enrolment, insurance, Meldezettel, rental, passport, bank, or other.
- `issuer`, `category`.
- `issue_date`, `expiry` / `expiry_date`, `deadline` / `action_deadline` as ISO `YYYY-MM-DD` strings or empty/null.
- `action` / `action_en`, `summary_en`, `required` / `required_documents`, `confidence`.
- `sourceImage`: resized JPEG data URL for scanned documents.
- `done`: optional array of indexes into `required` the user has ticked; drives the checklist progress bar.
- `evidence_boxes`: optional array of `{field,label,x,y,width,height}` with normalized 0–1000 coordinates.
- Optional sample marker.

Persistence key: `localStorage.docs`. There is no backend image retention. Browser storage has a size limit; source images are compressed to reduce quota risk. Older saved records may not include source images or evidence boxes.

## Dashboard behavior

- “Next up” panel appears near the top and shows nearest dated items, sorted by action deadline and then expiry fallback.
- Panel displays up to four dates and highlights the next date.
- Countdown colors: red when overdue or due within 14 days; amber within 60 days; green after 60 days. No-date records show “No deadline.”
- Category groups: Identity & Residence, University, Insurance, Housing, Money, Other.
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
- `scan.js`: scan logic (OpenAI read + local OCR), used by `vite.config.js` (dev middleware) and `api/scan.js` (Vercel function; `vercel.json` bundles OCR data).
- `evidence.js`: matches extracted dates/text to OCR positions to build evidence boxes.
- `index.html`: client entry point.
- `.env.example`: API-key template. `.env` is ignored by Git.

## Setup

```sh
npm install
cp .env.example .env
# Set OPENAI_API_KEY in .env
npm run dev
```

Open the local URL printed by Vite (default `http://127.0.0.1:5173/`). Restart Vite after changing `.env`. Never expose or commit the API key.

## Known limits

- Live vision requires network access, a valid key, and model availability.
- Vision summaries and classifications can be wrong. Users must review details before saving.
- Highlights only appear where OCR finds the matching text; a checklist box needs both its heading and last item found.
- Browser `localStorage` may fill when many source images are saved; the app then shows an error and keeps the review open instead of losing the record.
- Sample previews are rendered HTML, not original scans.
- No production authentication, database, or formal accessibility audit. Deployed on Vercel at https://klardocs-omega.vercel.app.
