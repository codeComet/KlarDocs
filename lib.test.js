import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalize, daysUntil, tone, countdown, icsText} from './lib.js';

test('normalize maps scan fields and keeps cleared values', () => {
  const r = normalize({title_en: 'Permit', expiry_date: '2027-01-01', required_documents: ['Passport', 3], category: 'Nope'});
  assert.equal(r.title, 'Permit');
  assert.equal(r.expiry, '2027-01-01');
  assert.deepEqual(r.required, ['Passport']);
  assert.equal(r.category, 'Other');
  assert.equal(normalize({...r, expiry: ''}).expiry, ''); // a user-cleared field must not snap back
});

test('countdown and tone', () => {
  const now = new Date(2027, 0, 10, 18);
  assert.equal(daysUntil('2027-01-10', now), 0);
  assert.equal(daysUntil('2027-01-08', now), -2);
  assert.equal(daysUntil('', now), null);
  assert.equal(tone(null), 'none');
  assert.equal(tone(14), 'red');
  assert.equal(tone(60), 'amber');
  assert.equal(tone(61), 'green');
  assert.equal(countdown(-1), '1 day overdue');
});

test('ics uses local 09:00, CRLF and escapes text', () => {
  const s = icsText(normalize({id: 1, title: 'Rent, dorm; A', deadline: '2027-05-31', action: 'Tell dorm'}), 1);
  assert.match(s, /DTSTART:20270530T090000\r\n/);
  assert.match(s, /SUMMARY:Rent\\, dorm\\; A\r\n/);
  assert.match(s, /DTSTAMP:\d{8}T\d{6}Z/);
});

test('evidence boxes come from OCR positions, not model guesses', async () => {
  const {locateEvidence} = await import('./evidence.js');
  const L = (text, x0, y0, x1, y1, words = []) => ({text, bbox: {x0, y0, x1, y1}, words});
  const W = (text, x0, y0, x1, y1) => ({text, bbox: {x0, y0, x1, y1}});
  const lines = [
    L('Verlängerung Ihres Aufenthaltstitels', 70, 214, 1144, 265),
    L('Gültig bis 14.04.2027', 106, 587, 695, 616, [W('Gültig', 106, 587, 200, 616), W('14.04.2027', 420, 587, 695, 616)]),
    L('bis 15.03.2027 ein.', 73, 937, 375, 961, [W('15.03.2027', 130, 937, 330, 961)]),
    L('Für den Antrag benötigen Sie:', 73, 1003, 546, 1034),
    L('* gültigen Reisepass', 75, 1069, 408, 1100),
    L('* Nachweis ausreichender finanzieller Mittel', 75, 1333, 785, 1357),
    L('15.03.2027', 864, 1467, 1097, 1496, [W('15.03.2027', 864, 1467, 1097, 1496)]),
  ];
  const boxes = locateEvidence(lines, {expiry_date: '2027-04-14', action_deadline: '2027-03-15', title_de: 'Verlängerung Ihres Aufenthaltstitels', checklist_heading: 'Für den Antrag benötigen Sie:', checklist_last_item: 'Nachweis ausreichender finanzieller Mittel'}, 1240, 1754);
  const by = f => boxes.filter(b => b.field === f);
  assert.equal(by('expiry_date').length, 1);
  assert.equal(by('expiry_date')[0].x, Math.round(416 / 1240 * 1000));
  assert.equal(by('action_deadline').length, 2); // body text and the FRIST stamp
  assert.equal(by('title').length, 1);
  const req = by('required_documents')[0];
  assert.ok(req.y < 1003 / 1754 * 1000 && req.y + req.height > 1357 / 1754 * 1000);
  assert.ok(boxes.every(b => b.x >= 0 && b.y >= 0 && b.x + b.width <= 1000 && b.y + b.height <= 1000));
});

test('records saved under the old University category load as Education', () => {
  assert.equal(normalize({category: 'University'}).category, 'Education');
  assert.equal(normalize({category: 'Work'}).category, 'Work');
  assert.equal(normalize({category: 'Nope'}).category, 'Other');
});
