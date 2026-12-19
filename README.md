# KlarDocs

**Live demo:** https://klardocs-omega.vercel.app

KlarDocs helps international students in Austria make sense of German paperwork. Snap a photo of a residence permit, enrolment letter, insurance notice, Meldezettel or rental contract and KlarDocs:

- translates it into plain English,
- pulls out the expiry date and any action deadline,
- lists what you need to prepare,
- highlights where each fact appears on the original document,
- keeps everything on a dashboard with countdowns, and
- lets you download a calendar reminder (`.ics`).

The app sits behind a sign-in screen. For now there is a single demo account, set with the `DEMO_USER`/`DEMO_PASS` environment variables. Sessions are signed HttpOnly cookies, and `/api/scan` refuses requests without one.

Your documents are saved only in your browser (`localStorage`). There's no account or database. Scanned images are sent to OpenAI to be read; the highlight boxes come from OCR that runs on the server. It's a demo, so **don't upload a real passport or residence permit**. Use the five built-in sample documents, which also work without an API key.

## How it works

1. The browser shrinks the photo (1400 px max, JPEG) and posts it to `POST /api/scan`.
2. The server sends the image to OpenAI `gpt-4o-mini`, which returns structured fields and translations.
3. At the same time, Tesseract.js (German) runs OCR to find the matching text on the page and places the evidence boxes.
4. You review and edit the result, then save it.

## Stack

React + Vite frontend; Node endpoints in `api/` (`session.js` for sign-in, `scan.js`) that run as Vercel functions in production and as Vite middleware in dev; OpenAI and Tesseract.js for reading documents.

## Run locally

```sh
npm install
cp .env.example .env   # then set OPENAI_API_KEY, DEMO_USER, DEMO_PASS, AUTH_SECRET
npm run dev
npm test
```

## Deploy

Deploys to Vercel as-is. Set `OPENAI_API_KEY`, `DEMO_USER`, `DEMO_PASS` and `AUTH_SECRET` in the project's environment variables.

See [project.md](project.md) for the full product and design spec.
