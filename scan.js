import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import {createWorker} from 'tesseract.js';
import path from 'node:path';
import {locateEvidence} from './evidence.js';

// Local OCR supplies evidence-box positions; language data ships in node_modules (no runtime download).
const langPath = path.join(process.cwd(), 'node_modules/@tesseract.js-data/deu/4.0.0_best_int');
let ocrWorker;
async function ocrLines(dataUrl) {
  ocrWorker ??= createWorker('deu', 1, {langPath, cacheMethod: 'none'});
  const {data} = await (await ocrWorker).recognize(Buffer.from(dataUrl.split(',')[1], 'base64'), {}, {blocks: true});
  return data.blocks.flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({text: l.text, bbox: l.bbox, words: l.words.map(w => ({text: w.text, bbox: w.bbox}))}));
}

const PROMPT = 'Read this official document. It can come from any country and be written in any language. Return JSON fields document_type,title_en,title_de,issuer,category,issue_date,expiry_date,action_deadline,action_en,required_documents,summary_en,confidence,checklist_heading,checklist_last_item. title_de is the document title and issuer the issuing organisation, both copied exactly as printed in the original language. required_documents is an array of the documents/steps the reader must prepare, each in short plain English. checklist_heading is the exact printed heading line introducing the list of required documents, and checklist_last_item the exact printed text of its last item (original language, without bullet); null when there is no such list. document_type must be residence_permit|visa|enrolment|employment|insurance|address_registration|rental|tax|passport|bank|other. category must be Identity & Residence|Education|Work|Insurance|Housing|Money|Other. Dates may be written in any local format (for example 31.12.2027, 12/31/2027, 2027年12月31日); interpret them using the conventions of the document\'s country and output YYYY-MM-DD, or null when the date is ambiguous or missing. Never guess dates. action_deadline requires an explicit calendar date telling the reader to act by that date. Relative/conditional rules such as \"report a move within 3 days\" are NOT document deadlines: set action_deadline=null and explain the rule in action_en. Do not convert a duration into a date. Address registration certificates (for example Meldezettel, Anmeldung, 住民票) normally have no expiry_date. Write title_en, action_en and summary_en in simple English. Respond with the JSON object only.';

// shortcut: one fixed model per provider; update these IDs when a provider retires one.
export const MODELS = {openai: 'gpt-4o-mini', google: 'gemini-3.5-flash-lite', anthropic: 'claude-opus-5-5'};
const NAMES = {openai: 'OpenAI', google: 'Google Gemini', anthropic: 'Anthropic Claude'};
const TIMEOUT = 50000;

// Provider failures never reuse the provider's HTTP status: a 401 from OpenAI must not look like our own "signed out".
function providerError(provider, status, detail) {
  const name = NAMES[provider];
  const message = status === 401 || status === 403 ? `${name} rejected your API key. Check it in Settings.`
    : status === 429 ? `${name} says you hit a rate limit or ran out of credit. Check your ${name} billing, then try again.`
    : status === 408 || status === 'timeout' ? 'Document reading timed out. Try again.'
    : `${name} could not read the document${detail ? `: ${String(detail).slice(0, 200)}` : '.'}`;
  return Object.assign(new Error(message), {status: 502});
}

// Models sometimes wrap JSON in prose or code fences.
export function parseJson(text) {
  const s = String(text ?? '');
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j < i) throw Object.assign(new Error('The model did not return document details. Try again.'), {status: 502});
  try { return JSON.parse(s.slice(i, j + 1)); } catch { throw Object.assign(new Error('The model returned malformed details. Try again.'), {status: 502}); }
}

async function readWithModel(provider, apiKey, image) {
  const [, mime, data] = image.match(/^data:(image\/[\w.+-]+);base64,(.+)$/) || [];
  if (!data) throw Object.assign(new Error('Upload a valid image.'), {status: 400});
  try {
    if (provider === 'openai') {
      const client = new OpenAI({apiKey, timeout: TIMEOUT, maxRetries: 0});
      const r = await client.chat.completions.create({
        model: MODELS.openai,
        response_format: {type: 'json_object'},
        messages: [{role: 'user', content: [{type: 'text', text: PROMPT}, {type: 'image_url', image_url: {url: image}}]}]
      });
      return parseJson(r.choices[0]?.message?.content);
    }
    if (provider === 'anthropic') {
      const client = new Anthropic({apiKey, timeout: TIMEOUT, maxRetries: 0});
      const r = await client.beta.messages.create({
        model: MODELS.anthropic,
        max_tokens: 16000,
        output_config: {effort: 'low'},
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{role: 'user', content: [{type: 'image', source: {type: 'base64', media_type: mime, data}}, {type: 'text', text: PROMPT}]}]
      });
      if (r.stop_reason === 'refusal') throw Object.assign(new Error('Claude declined to read this document. Try another provider.'), {status: 502});
      return parseJson(r.content.filter(b => b.type === 'text').map(b => b.text).join(''));
    }
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELS.google}:generateContent`, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-goog-api-key': apiKey},
      body: JSON.stringify({contents: [{parts: [{inline_data: {mime_type: mime, data}}, {text: PROMPT}]}], generationConfig: {responseMimeType: 'application/json'}}),
      signal: AbortSignal.timeout(TIMEOUT)
    });
    const j = await res.json().catch(() => ({}));
    // Gemini reports a bad key as 400 API_KEY_INVALID.
    if (!res.ok) throw providerError('google', /API_KEY_INVALID|API key not valid/i.test(j.error?.message) ? 401 : res.status, j.error?.message);
    return parseJson(j.candidates?.[0]?.content?.parts?.map(p => p.text).join(''));
  } catch (e) {
    if (e.status === 502 || e.status === 400) throw e;
    const timeout = e.name === 'TimeoutError' || /timeout|timed out/i.test(e.name + e.message);
    throw providerError(provider, timeout ? 'timeout' : e.status, e.message);
  }
}

// Shared by the Vite dev middleware and the Vercel function (api/scan.js).
export async function scanDocument({image, width, height, provider, apiKey}) {
  if (!NAMES[provider]) throw Object.assign(new Error('Choose an AI provider in Settings.'), {status: 400});
  if (typeof apiKey !== 'string' || apiKey.length < 10 || apiKey.length > 500) throw Object.assign(new Error('Add your API key in Settings.'), {status: 400});
  if (typeof image !== 'string' || !image.startsWith('data:image/')) throw Object.assign(new Error('Upload a valid image.'), {status: 400});
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4000)) throw Object.assign(new Error('Upload a valid image.'), {status: 400});
  const ocr = ocrLines(image).catch(e => { console.warn('[klardocs] OCR failed, no highlights:', e.message); return []; });
  const parsed = await readWithModel(provider, apiKey.trim(), image);
  const str = v => (typeof v === 'string' ? v : null);
  // A conditional move-reporting period is not a dated document deadline.
  if (parsed.document_type === 'address_registration') { parsed.action_deadline = null; parsed.expiry_date = null; }
  const types = ['residence_permit','visa','enrolment','employment','insurance','address_registration','rental','tax','passport','bank','other'];
  const categories = ['Identity & Residence','Education','Work','Insurance','Housing','Money','Other'];
  if (!types.includes(parsed.document_type)) parsed.document_type = 'other';
  if (!categories.includes(parsed.category)) parsed.category = 'Other';
  parsed.title_en = typeof parsed.title_en === 'string' && parsed.title_en.trim() ? parsed.title_en.trim() : 'Scanned document';
  parsed.title_de = typeof parsed.title_de === 'string' ? parsed.title_de : null;
  parsed.issuer = typeof parsed.issuer === 'string' ? parsed.issuer : null;
  parsed.action_en = typeof parsed.action_en === 'string' ? parsed.action_en : 'Check the document for any required next steps.';
  parsed.summary_en = typeof parsed.summary_en === 'string' ? parsed.summary_en : parsed.action_en;
  parsed.required_documents = Array.isArray(parsed.required_documents) ? parsed.required_documents.filter(x => typeof x === 'string') : [];
  parsed.confidence = Number.isFinite(parsed.confidence) ? Math.min(1, Math.max(0, parsed.confidence)) : 0;
  for (const field of ['issue_date','expiry_date','action_deadline']) { if (parsed[field] !== null && !/^\d{4}-\d{2}-\d{2}$/.test(parsed[field])) parsed[field] = null; }
  parsed.evidence_boxes = locateEvidence(await ocr, {...parsed, checklist_heading: str(parsed.checklist_heading), checklist_last_item: str(parsed.checklist_last_item)}, width, height);
  delete parsed.checklist_heading; delete parsed.checklist_last_item;
  return parsed;
}
