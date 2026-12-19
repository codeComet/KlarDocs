import {scanDocument} from '../scan.js';

export const config = {maxDuration: 60};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({error: 'Use POST /api/scan'});
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({error: 'Vision unavailable — OPENAI_API_KEY is not set. Use a sample document or add manually.'});
  try {
    res.json(await scanDocument(req.body || {}, process.env.OPENAI_API_KEY));
  } catch (error) {
    const message = error.name === 'TimeoutError' || error.name === 'APIConnectionTimeoutError' ? 'Document reading timed out. Try again or use a sample document.' : (error.message || 'Could not read document. Try a sample or add it manually.');
    res.status(422).json({error: message});
  }
}
