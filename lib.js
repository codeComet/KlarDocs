// Pure helpers shared by the app and its tests.

export const CATEGORIES = ['Identity & Residence', 'Education', 'Work', 'Insurance', 'Housing', 'Money', 'Other'];
const RENAMED = {University: 'Education'}; // records saved before the category was renamed

const list = x => (Array.isArray(x) ? x.filter(t => typeof t === 'string') : []);

// One record shape for scans, samples and older saved records (which used *_en / *_date names).
export function normalize(x = {}) {
  return {
    ...x,
    title: x.title ?? x.title_en ?? '',
    de: x.de ?? x.title_de ?? '',
    issuer: x.issuer ?? '',
    category: CATEGORIES.includes(RENAMED[x.category] ?? x.category) ? RENAMED[x.category] ?? x.category : 'Other',
    expiry: x.expiry ?? x.expiry_date ?? '',
    deadline: x.deadline ?? x.action_deadline ?? '',
    action: x.action ?? x.action_en ?? '',
    summary: x.summary ?? x.summary_en ?? '',
    required: list(x.required ?? x.required_documents),
    evidence_boxes: Array.isArray(x.evidence_boxes) ? x.evidence_boxes : [],
  };
}

export const dueDate = x => x.deadline || x.expiry || '';

export function daysUntil(iso, now = new Date()) {
  if (!iso) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(iso + 'T00:00:00') - today) / 86400000); // round: DST days are 23/25h
}

export const tone = n => (n === null ? 'none' : n <= 14 ? 'red' : n <= 60 ? 'amber' : 'green');

export const countdown = n =>
  n === null ? 'No deadline' : n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'Due today' : `${n} day${n === 1 ? '' : 's'} left`;

const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/[;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
const pad = n => String(n).padStart(2, '0');
// Floating local time: calendars show 09:00 in the user's own zone.
const local = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

export function icsText(x, daysBefore = 7, now = new Date()) {
  const due = dueDate(x);
  const start = new Date(due + 'T09:00:00');
  start.setDate(start.getDate() - daysBefore);
  const end = new Date(start.getTime() + 30 * 60000);
  const kind = x.deadline ? 'Action deadline' : 'Expiry date';
  const desc = [x.action, `${kind}: ${new Date(due + 'T00:00').toLocaleDateString('en-GB')}`, ...(x.required.length ? ['Prepare: ' + x.required.join(', ')] : [])].join('\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KlarDocs//EN', 'BEGIN:VEVENT',
    `UID:${x.id}-${daysBefore}@klardocs`, `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART:${local(start)}`, `DTEND:${local(end)}`,
    `SUMMARY:${esc(x.title)}`, `DESCRIPTION:${esc(desc)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${esc(x.title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
