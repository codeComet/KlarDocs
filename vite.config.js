import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import OpenAI from 'openai';
import {createWorker} from 'tesseract.js';
import {fileURLToPath} from 'node:url';
import {locateEvidence} from './evidence.js';

// Local OCR supplies evidence-box positions; language data ships in node_modules (no runtime download).
const langPath = fileURLToPath(new URL('./node_modules/@tesseract.js-data/deu/4.0.0_best_int', import.meta.url));
let ocrWorker;
async function ocrLines(dataUrl) {
  ocrWorker ??= createWorker('deu', 1, {langPath, cacheMethod: 'none'});
  const {data} = await (await ocrWorker).recognize(Buffer.from(dataUrl.split(',')[1], 'base64'), {}, {blocks: true});
  return data.blocks.flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({text: l.text, bbox: l.bbox, words: l.words.map(w => ({text: w.text, bbox: w.bbox}))}));
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiKey = env.OPENAI_API_KEY || process.env.OPENAI_API_KEY;

  return {
    plugins: [react(), {
      name: 'klardocs-scan-api',
      configureServer(server) {
        server.middlewares.use('/api/scan', async (req, res) => {
          res.setHeader('content-type', 'application/json');
          if (req.method !== 'POST') {
            res.statusCode = 405;
            return res.end(JSON.stringify({error: 'Use POST /api/scan'}));
          }
          if (!apiKey) {
            res.statusCode = 503;
            return res.end(JSON.stringify({error: 'Vision unavailable — add OPENAI_API_KEY to .env and restart the server, or use a sample document or add manually.'}));
          }

          let body = '';
          req.on('data', chunk => {
            body += chunk;
            if (body.length > 12_000_000) {
              res.statusCode = 413;
              res.end(JSON.stringify({error: 'Image is too large. Try a smaller photo.'}));
              req.destroy();
            }
          });
          req.on('end', async () => {
            try {
              const {image, width, height} = JSON.parse(body);
              if (typeof image !== 'string' || !image.startsWith('data:image/')) throw new Error('Upload a valid image.');
              if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4000)) throw new Error('Upload a valid image.');
              const ocr = ocrLines(image).catch(e => { console.warn('[klardocs] OCR failed, no highlights:', e.message); return []; });
              const client = new OpenAI({apiKey, timeout: 30000, maxRetries: 0});
              const result = await client.chat.completions.create({
                model: 'gpt-4o-mini',
                response_format: {type: 'json_object'},
                messages: [{role: 'user', content: [
                  {type: 'text', text: 'Read this Austrian student document, usually German. Return JSON fields document_type,title_en,title_de,issuer,category,issue_date,expiry_date,action_deadline,action_en,required_documents,summary_en,confidence,checklist_heading,checklist_last_item. required_documents is an array of the documents/steps the student must prepare, each translated into short plain English (never German). title_de and issuer must be copied exactly as printed in the original language. checklist_heading is the exact printed heading line introducing the list of required documents, and checklist_last_item the exact printed text of its last item (original language, without bullet); null when there is no such list. document_type must be residence_permit|enrolment|insurance|meldezettel|rental|passport|bank|other. category must be Identity & Residence|University|Insurance|Housing|Money|Other. Dates are DD.MM.YYYY; output YYYY-MM-DD or null. Never guess dates. action_deadline requires an explicit calendar date telling the student to act by that date. Relative/conditional rules such as \"report a move within 3 days\" are NOT document deadlines: set action_deadline=null and explain the rule in action_en. Do not convert a duration into a date. Meldezettel normally has no expiry_date. Translate action to simple English.'},
                  {type: 'image_url', image_url: {url: image}}
                ]}]
              });
              const parsed = JSON.parse(result.choices[0].message.content);
              const str = v => (typeof v === 'string' ? v : null);
              // A conditional move-reporting period is not a dated document deadline.
              if (parsed.document_type === 'meldezettel') { parsed.action_deadline = null; parsed.expiry_date = null; }
              const types = ['residence_permit','enrolment','insurance','meldezettel','rental','passport','bank','other'];
              const categories = ['Identity & Residence','University','Insurance','Housing','Money','Other'];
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
              res.end(JSON.stringify(parsed));
            } catch (error) {
              res.statusCode = 422;
              const message = error.name === 'TimeoutError' || error.name === 'APIConnectionTimeoutError' ? 'Document reading timed out. Try again or use a sample document.' : (error.message || 'Could not read document. Try a sample or add it manually.');
              res.end(JSON.stringify({error: message}));
            }
          });
        });
      }
    }]
  };
});
