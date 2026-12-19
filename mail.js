// Sends through Resend's REST API (no client library), from noreply@ the domain the Vercel Resend integration set up
// (RESEND_EMAIL_DOMAIN); EMAIL_FROM overrides it.
export async function sendEmail(to, subject, text, replyTo) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !(process.env.EMAIL_FROM || process.env.RESEND_EMAIL_DOMAIN)) throw Object.assign(new Error('Email is not configured on the server.'), {status: 503});
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'},
    body: JSON.stringify({from: process.env.EMAIL_FROM || `KlarDocs <noreply@${process.env.RESEND_EMAIL_DOMAIN}>`, to: [to], subject, text, ...(replyTo && {reply_to: replyTo})}),
    signal: AbortSignal.timeout(10000)
  }).catch(() => null);
  if (!res?.ok) throw Object.assign(new Error('We could not send the email. Try again in a moment.'), {status: 502});
}

// Links point at a fixed origin, never at the request's Host header.
export const appUrl = () => process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:5173');
