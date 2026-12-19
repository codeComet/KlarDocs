// Places evidence boxes from OCR word/line positions, matched against the text the vision model extracted.
// The model only reads; it never supplies coordinates (its guessed positions were unreliable).

const norm = s => String(s ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');
const digits = s => String(s ?? '').replace(/\D/g, '');

// ISO 2027-04-14 -> "14042027", how DD.MM.YYYY reads once punctuation is stripped.
const dateKey = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4) : '');

const findLine = (lines, quote, from = 0) => {
  const q = norm(quote).slice(0, 24);
  if (q.length < 4) return -1;
  for (let i = from; i < lines.length; i++) if (norm(lines[i].text).includes(q)) return i;
  return -1;
};

const union = bs => ({x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1))});

// lines: [{text, bbox:{x0,y0,x1,y1}, words:[{text,bbox}]}] in image pixels. Returns boxes normalized to 0–1000.
export function locateEvidence(lines, doc, width, height) {
  const out = [];
  const add = (field, label, b, pad = 4) => {
    const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad), x1 = Math.min(width, b.x1 + pad), y1 = Math.min(height, b.y1 + pad);
    out.push({field, label, x: Math.round(x0 / width * 1000), y: Math.round(y0 / height * 1000), width: Math.round((x1 - x0) / width * 1000), height: Math.round((y1 - y0) / height * 1000)});
  };

  for (const [field, label] of [['expiry_date', 'Expiry date'], ['action_deadline', 'Action deadline']]) {
    const key = dateKey(doc[field]);
    if (!key) continue;
    for (const l of lines) for (const w of l.words) if (digits(w.text) === key) add(field, label, w.bbox);
  }

  const t = findLine(lines, doc.title_de);
  if (t >= 0) add('title', 'Title', lines[t].bbox);
  const iss = findLine(lines, doc.issuer);
  if (iss >= 0) add('issuer', 'Issuer', lines[iss].bbox);

  const head = findLine(lines, doc.checklist_heading);
  const last = head >= 0 ? findLine(lines, doc.checklist_last_item, head) : -1;
  if (last >= 0) add('required_documents', 'What to prepare', union(lines.slice(head, last + 1).map(l => l.bbox)), 8);

  return out.slice(0, 12);
}
