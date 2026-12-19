import {scanDocument} from '../scan.js';
import {sessionUser, limited, send, sendError, readJson} from '../auth.js';

export const config = {maxDuration: 90};

// Uses the signed-in user's own provider key, sent with each request and never stored or logged here.
export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, {error: 'Use POST /api/scan'});
    const {user} = await sessionUser(req) ?? {};
    if (!user) return send(res, 401, {error: 'Please sign in again.'});
    if (await limited(req, 'scan', 60, 3600, user)) return send(res, 429, {error: 'Scan limit reached (60 per hour). Try again later.'});
    send(res, 200, await scanDocument(await readJson(req, 4_000_000)));
  } catch (e) {
    sendError(res, e);
  }
}
