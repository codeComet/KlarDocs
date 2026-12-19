import {sessionUser, limited, send, sendError, readJson} from '../auth.js';
import {sendEmail} from '../mail.js';

// Signed-in users only, so replies have a real (verified) address and the form can't be used to spam the inbox.
export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});
    const {user, rec} = await sessionUser(req) ?? {};
    if (!user) return send(res, 401, {error: 'Please sign in again.'});
    const {message} = await readJson(req, 20_000);
    const text = typeof message === 'string' ? message.trim() : '';
    if (text.length < 5 || text.length > 5000) return send(res, 400, {error: 'Write between 5 and 5,000 characters.'});
    if (await limited(req, 'feedback', 5, 3600, user)) return send(res, 429, {error: 'You have sent a lot of feedback recently. Try again in an hour.'});
    await sendEmail(process.env.FEEDBACK_TO || 'hello@devbishal.com', `KlarDocs feedback from ${user}`,
      `${text}\n\n---\nFrom: ${user} <${rec.email}>\nSent: ${new Date().toISOString()}\nReply to this email to answer them directly.\n`, rec.email);
    send(res, 200, {sent: true});
  } catch (e) {
    sendError(res, e);
  }
}
