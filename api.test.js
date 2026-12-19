import test from 'node:test';
import assert from 'node:assert/strict';
import session from './api/session.js';
import docs from './api/docs.js';
import scan from './api/scan.js';
import feedback from './api/feedback.js';

// In-memory stand-ins for the Upstash REST pipeline and the Resend API.
const store = new Map();
const mail = [];
const run = ([cmd, k, ...a]) => {
  const h = () => store.get(k) ?? new Map();
  switch (cmd) {
    case 'SET': if (a[1] === 'NX' && store.has(k)) return null; store.set(k, a[0]); return 'OK';
    case 'GET': return store.get(k) ?? null;
    case 'GETDEL': { const v = store.get(k) ?? null; store.delete(k); return v; }
    case 'DEL': return [k, ...a].filter(x => store.delete(x)).length;
    case 'INCR': store.set(k, String(+(store.get(k) ?? 0) + 1)); return +store.get(k);
    case 'EXPIRE': case 'PERSIST': return 1;
    case 'HSET': { const m = h(); m.set(a[0], a[1]); store.set(k, m); return 1; }
    case 'HDEL': return +h().delete(a[0]);
    case 'HLEN': return h().size;
    case 'HEXISTS': return +h().has(a[0]);
    case 'HGETALL': return [...h()].flat();
    case 'HKEYS': return [...h().keys()];
  }
  throw new Error('unsupported ' + cmd);
};
globalThis.fetch = async (url, {body}) => {
  if (String(url).startsWith('https://api.resend.com/')) { mail.push(JSON.parse(body)); return new Response('{}'); }
  assert.ok(String(url).endsWith('/pipeline'));
  return new Response(JSON.stringify(JSON.parse(body).map(c => ({result: run(c)}))));
};
Object.assign(process.env, {KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', AUTH_SECRET: 's3cret', ESCROW_SECRET: 'escrow', RESEND_API_KEY: 'r', RESEND_EMAIL_DOMAIN: 'mail.test', APP_URL: 'https://app.test'});

async function call(handler, {method = 'GET', url = '/', body, cookie = '', ip = '1.1.1.1'} = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); }};
  await handler({method, url, body, headers: {cookie, 'x-forwarded-for': ip}}, res);
  return {status: res.statusCode, body: res.body, cookie: (res.headers['set-cookie'] || '').split(';')[0]};
}
const post = (body, opts = {}) => call(session, {method: 'POST', ...opts, body});
const A = 'a'.repeat(64), B = 'b'.repeat(64), W = 'V'.repeat(60), KEY = 'K'.repeat(43) + '=';
const lastLink = (to, kind) => mail.filter(m => m.to[0] === to).at(-1)?.text.match(new RegExp(`https://app\\.test/\\?${kind}=([\\w-]{43})`))?.[1];
const signup = (user, email, auth = A, ip = '1.1.1.1') => post({mode: 'signup', user, email, auth, wrapped: W, escrow: KEY}, {ip});
async function verified(user, email, auth = A, ip) {
  assert.equal((await signup(user, email, auth, ip)).status, 200);
  assert.equal((await post({mode: 'verify', token: lastLink(email, 'verify')})).status, 200);
  return (await post({mode: 'login', user, auth}, {ip})).cookie;
}

test('signup needs email verification; one account per email', async () => {
  const s = await signup('Alice', 'Alice@Example.com');
  assert.equal(s.status, 200);
  assert.equal(s.cookie, '', 'no session before verification');
  assert.equal(mail.at(-1).to[0], 'alice@example.com');
  const pending = await post({mode: 'login', user: 'alice', auth: A});
  assert.equal(pending.status, 403);
  assert.match(pending.body.error, /Confirm your email/);
  assert.equal((await signup('alice2', 'ALICE@example.com')).status, 409, 'email already used');
  assert.equal((await signup('alice', 'other@example.com')).status, 409, 'username taken');
  assert.equal((await post({mode: 'verify', token: 'x'.repeat(43)})).status, 400);
  const token = lastLink('alice@example.com', 'verify');
  assert.equal((await post({mode: 'verify', token})).status, 200);
  assert.equal((await post({mode: 'verify', token})).status, 400, 'link is single use');
  const ok = await post({mode: 'login', user: 'alice', auth: A});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.wrapped, W);
  assert.equal((await post({mode: 'login', user: 'alice', auth: B})).status, 401);
  assert.equal((await signup('bad', 'not-an-email')).status, 400);
  assert.ok(!JSON.stringify([...store]).includes(A), 'auth key not stored in clear');
  assert.ok(!JSON.stringify([...store]).includes(KEY), 'data key not stored in clear');
});

test('plus-addresses and Gmail dots cannot create duplicate accounts', async () => {
  assert.equal((await signup('gina', 'Gina.Lee+work@gmail.com', A, '7.7.7.1')).status, 200);
  for (const dup of ['ginalee@gmail.com', 'gina.lee+other@googlemail.com', 'GINALEE+x@GMAIL.COM'])
    assert.equal((await signup('gina' + dup.length, dup, A, '7.7.7.2')).status, 409, dup);
  assert.equal(mail.at(-1).to[0], 'gina.lee+work@gmail.com', 'stores and mails the address as typed');
  assert.equal((await signup('hank', 'hank+a@example.com', A, '7.7.7.3')).status, 200);
  assert.equal((await signup('hank2', 'hank@example.com', A, '7.7.7.4')).status, 409, '+tag stripped for every provider');
  assert.equal((await signup('hank3', 'h.ank@example.com', A, '7.7.7.5')).status, 200, 'dots only ignored for Gmail');
  await post({mode: 'verify', token: lastLink('gina.lee+work@gmail.com', 'verify')});
  await post({mode: 'forgot', email: 'ginalee@gmail.com'}, {ip: '7.7.7.6'});
  assert.equal(mail.at(-1).to[0], 'gina.lee+work@gmail.com', 'reset goes to the account address, not the typed alias');
});

test('docs are per-user and validated', async () => {
  const alice = (await post({mode: 'login', user: 'alice', auth: A})).cookie;
  const bob = await verified('bob', 'bob@example.com', B, '2.2.2.2');
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '1', data: 'Q0lQSEVS', image: 'SU1H'}})).status, 200);
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '../x', data: 'Q0lQSEVS'}})).status, 400);
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '2', data: '<script>'}})).status, 400);
  assert.deepEqual((await call(docs, {cookie: alice})).body.docs, {1: 'Q0lQSEVS'});
  assert.equal((await call(docs, {cookie: alice, url: '/api/docs?id=1'})).body.image, 'SU1H');
  assert.deepEqual((await call(docs, {cookie: bob})).body.docs, {});
  assert.equal((await call(docs, {cookie: bob, url: '/api/docs?id=1'})).status, 404);
  assert.equal((await call(docs, {method: 'DELETE', cookie: alice, url: '/api/docs?id=1'})).status, 200);
  assert.equal((await call(docs, {})).status, 401);
  assert.equal((await call(docs, {cookie: 'kd_session=forged.abc.9999999999.sig'})).status, 401);
});

test('forgot password emails a link that restores the same data key', async () => {
  const sentBefore = mail.length;
  assert.equal((await post({mode: 'forgot', email: 'nobody@example.com'})).body.sent, true, 'same answer for unknown emails');
  assert.equal(mail.length, sentBefore);
  const phone = (await post({mode: 'login', user: 'alice', auth: A})).cookie;
  assert.equal((await post({mode: 'forgot', email: ' ALICE@example.com '})).status, 200);
  const token = lastLink('alice@example.com', 'reset');
  assert.ok(token);
  assert.equal((await post({mode: 'reset-key', token: 'y'.repeat(43)})).status, 400);
  const k = await post({mode: 'reset-key', token});
  assert.deepEqual(k.body, {user: 'alice', key: KEY});
  const NEW = 'c'.repeat(64), NW = 'N'.repeat(60);
  const r = await post({mode: 'reset', token, auth: NEW, wrapped: NW});
  assert.equal(r.status, 200);
  assert.ok(r.cookie.startsWith('kd_session='));
  assert.equal((await post({mode: 'reset', token, auth: NEW, wrapped: NW})).status, 400, 'link is single use');
  assert.equal((await call(docs, {cookie: phone})).status, 401, 'other devices signed out');
  assert.equal((await post({mode: 'login', user: 'alice', auth: A})).status, 401);
  assert.equal((await post({mode: 'login', user: 'alice', auth: NEW})).body.wrapped, NW);
});

test('change password needs the current one and signs out other devices', async () => {
  const laptop = await verified('erin', 'erin@example.com', A, '5.5.5.5');
  const phone = (await post({mode: 'login', user: 'erin', auth: A}, {ip: '5.5.5.6'})).cookie;
  const NEW = 'e'.repeat(64), NW = 'E'.repeat(60);
  assert.equal((await post({mode: 'change', auth: A, newAuth: NEW, wrapped: NW})).status, 401, 'needs a session');
  assert.equal((await post({mode: 'change', auth: B, newAuth: NEW, wrapped: NW}, {cookie: laptop})).status, 403);
  const ch = await post({mode: 'change', auth: A, newAuth: NEW, wrapped: NW}, {cookie: laptop});
  assert.equal(ch.status, 200);
  assert.equal((await call(docs, {cookie: phone})).status, 401);
  assert.equal((await call(docs, {cookie: ch.cookie})).status, 200);
  assert.equal((await post({mode: 'login', user: 'erin', auth: NEW}, {ip: '5.5.5.7'})).body.wrapped, NW);
});

test('delete account frees the email and old cookies cannot reach a reused username', async () => {
  const c = await verified('finn', 'finn@example.com', A, '6.6.6.6');
  await call(docs, {method: 'PUT', cookie: c, body: {id: '7', data: 'Q0lQSEVS', image: 'SU1H'}});
  assert.equal((await post({mode: 'delete', auth: B}, {cookie: c})).status, 403);
  assert.equal((await post({mode: 'delete', auth: A}, {cookie: c})).status, 200);
  assert.ok(![...store.keys()].some(k => /finn/.test(k) && !k.startsWith('rl:') && !k.startsWith('token:')), 'no user, email, docs or image keys left');
  assert.equal((await call(docs, {cookie: c})).status, 401);
  await verified('finn', 'finn@example.com', B, '6.6.6.8');
  assert.equal((await call(docs, {cookie: c})).status, 401, 'deleted account cookie must not open the new account');
});

test('scan requires a session and a provider key; login is rate limited', async () => {
  assert.equal((await call(scan, {method: 'POST', body: {}})).status, 401);
  const bob = (await post({mode: 'login', user: 'bob', auth: B}, {ip: '3.3.3.3'})).cookie;
  const r = await call(scan, {method: 'POST', cookie: bob, body: {provider: 'openai', image: 'data:image/jpeg;base64,AA', width: 1, height: 1}});
  assert.equal(r.status, 400);
  assert.match(r.body.error, /API key/);
  let last;
  for (let i = 0; i < 21; i++) last = await post({mode: 'login', user: 'bob', auth: A}, {ip: '9.9.9.9'});
  assert.equal(last.status, 429);
});

test('feedback goes to the owner with the user as reply-to', async () => {
  assert.equal((await call(feedback, {method: 'POST', body: {message: 'Hello there'}})).status, 401);
  const bob = (await post({mode: 'login', user: 'bob', auth: B}, {ip: '8.8.8.1'})).cookie;
  assert.equal((await call(feedback, {method: 'POST', cookie: bob, body: {message: 'hi'}})).status, 400);
  const r = await call(feedback, {method: 'POST', cookie: bob, body: {message: 'The date picker is confusing'}});
  assert.equal(r.status, 200);
  const m = mail.at(-1);
  assert.deepEqual([m.to[0], m.reply_to, m.subject], ['hello@devbishal.com', 'bob@example.com', 'KlarDocs feedback from bob']);
  assert.match(m.text, /The date picker is confusing/);
  for (let i = 0; i < 4; i++) await call(feedback, {method: 'POST', cookie: bob, body: {message: 'again ' + i}});
  assert.equal((await call(feedback, {method: 'POST', cookie: bob, body: {message: 'one too many'}})).status, 429);
});

test('signup limit counts only successful sign-ups', async () => {
  const ip = '9.9.9.9';
  assert.equal((await signup('rl0', 'rl0@example.com', A, ip)).status, 200);
  for (let i = 0; i < 6; i++) assert.equal((await signup('rl0', `x${i}@example.com`, A, ip)).status, 409, 'taken username does not count');
  for (let i = 1; i < 5; i++) assert.equal((await signup(`rl${i}`, `rl${i}@example.com`, A, ip)).status, 200);
  assert.equal((await signup('rl5', 'rl5@example.com', A, ip)).status, 429, '6th successful sign-up is blocked');
});
