import {scanDocument} from '../scan.js';
import {sessionUser, send, readJson} from '../auth.js';

export const config = {maxDuration: 60};

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, {error: 'Use POST /api/scan'});
  if (!sessionUser(req)) return send(res, 401, {error: 'Please sign in again.'});
  if (!process.env.OPENAI_API_KEY) return send(res, 503, {error: 'Vision unavailable — OPENAI_API_KEY is not set. Use a sample document or add manually.'});
  try {
    send(res, 200, await scanDocument(await readJson(req, 12_000_000), process.env.OPENAI_API_KEY));
  } catch (error) {
    const message = error.name === 'TimeoutError' || error.name === 'APIConnectionTimeoutError' ? 'Document reading timed out. Try again or use a sample document.' : (error.message || 'Could not read document. Try a sample or add it manually.');
    send(res, error.status || 422, {error: message});
  }
}
