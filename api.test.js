import test from 'node:test';
import assert from 'node:assert/strict';
import session from './api/session.js';
import docs from './api/docs.js';
import scan from './api/scan.js';

// In-memory stand-in for the Upstash REST pipeline endpoint.
const store = new Map();
const run = ([cmd, k, ...a]) => {
  const h = () => store.get(k) ?? new Map();
  switch (cmd) {
    case 'SET': if (a[1] === 'NX' && store.has(k)) return null; store.set(k, a[0]); return 'OK';
    case 'GET': return store.get(k) ?? null;
    case 'DEL': return [k, ...a].filter(x => store.delete(x)).length;
    case 'HKEYS': return [...h().keys()];
    case 'INCR': store.set(k, String(+(store.get(k) ?? 0) + 1)); return +store.get(k);
    case 'EXPIRE': return 1;
    case 'HSET': { const m = h(); m.set(a[0], a[1]); store.set(k, m); return 1; }
    case 'HDEL': return +h().delete(a[0]);
    case 'HLEN': return h().size;
    case 'HEXISTS': return +h().has(a[0]);
    case 'HGETALL': return [...h()].flat();
  }
  throw new Error('unsupported ' + cmd);
};
globalThis.fetch = async (url, {body}) => {
  assert.ok(String(url).endsWith('/pipeline'));
  return new Response(JSON.stringify(JSON.parse(body).map(c => ({result: run(c)}))));
};
Object.assign(process.env, {KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't', AUTH_SECRET: 's3cret'});

async function call(handler, {method = 'GET', url = '/', body, cookie = '', ip = '1.1.1.1'} = {}) {
  const res = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); }};
  await handler({method, url, body, headers: {cookie, 'x-forwarded-for': ip}}, res);
  return {status: res.statusCode, body: res.body, cookie: (res.headers['set-cookie'] || '').split(';')[0]};
}
const A = 'a'.repeat(64), B = 'b'.repeat(64), R = 'c'.repeat(64), W = 'V'.repeat(60), RW = 'R'.repeat(60);
const signup = (user, auth, ip) => call(session, {method: 'POST', body: {mode: 'signup', user, auth, wrapped: W, rauth: R, rwrapped: RW}, ip});

test('signup, duplicate, login, wrong password', async () => {
  const s = await signup('Alice', A);
  assert.equal(s.status, 200);
  assert.equal(s.body.user, 'alice');
  assert.equal((await call(session, {cookie: s.cookie})).body.user, 'alice');
  assert.equal((await signup('alice', B)).status, 409);
  assert.equal((await call(session, {method: 'POST', body: {mode: 'signup', user: 'carol', auth: A}})).status, 400);
  const ok = await call(session, {method: 'POST', body: {mode: 'login', user: 'alice', auth: A}});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.wrapped, W);
  assert.equal((await call(session, {method: 'POST', body: {mode: 'login', user: 'alice', auth: B}})).status, 401);
  assert.equal((await call(session, {method: 'POST', body: {mode: 'login', user: 'nobody', auth: A}})).status, 401);
  assert.equal((await call(session, {method: 'POST', body: {mode: 'login', user: 'x', auth: 'short'}})).status, 400);
  assert.ok(!JSON.stringify([...store]).includes(A), 'auth key must not be stored in clear');
});

test('docs are per-user and validated', async () => {
  const alice = (await call(session, {method: 'POST', body: {mode: 'login', user: 'alice', auth: A}})).cookie;
  const bob = (await signup('bob', B, '2.2.2.2')).cookie;
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '1', data: 'Q0lQSEVS', image: 'SU1H'}})).status, 200);
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '../x', data: 'Q0lQSEVS'}})).status, 400);
  assert.equal((await call(docs, {method: 'PUT', cookie: alice, body: {id: '2', data: '<script>'}})).status, 400);
  assert.deepEqual((await call(docs, {cookie: alice})).body.docs, {1: 'Q0lQSEVS'});
  assert.equal((await call(docs, {cookie: alice, url: '/api/docs?id=1'})).body.image, 'SU1H');
  assert.deepEqual((await call(docs, {cookie: bob})).body.docs, {});
  assert.equal((await call(docs, {cookie: bob, url: '/api/docs?id=1'})).status, 404);
  assert.equal((await call(docs, {method: 'DELETE', cookie: alice, url: '/api/docs?id=1'})).status, 200);
  assert.deepEqual((await call(docs, {cookie: alice})).body.docs, {});
  assert.equal((await call(docs, {})).status, 401);
  assert.equal((await call(docs, {cookie: 'kd_session=forged.9999999999.sig'})).status, 401);
});

test('scan requires a session and a provider key; login is rate limited', async () => {
  assert.equal((await call(scan, {method: 'POST', body: {}})).status, 401);
  const alice = (await call(session, {method: 'POST', body: {mode: 'login', user: 'alice', auth: A}, ip: '3.3.3.3'})).cookie;
  const r = await call(scan, {method: 'POST', cookie: alice, body: {provider: 'openai', image: 'data:image/jpeg;base64,AA', width: 1, height: 1}});
  assert.equal(r.status, 400);
  assert.match(r.body.error, /API key/);
  let last;
  for (let i = 0; i < 21; i++) last = await call(session, {method: 'POST', body: {mode: 'login', user: 'alice', auth: B}, ip: '9.9.9.9'});
  assert.equal(last.status, 429);
});

test('recovery code resets the password and keeps the wrapped key', async () => {
  const post = (body, ip = '4.4.4.4') => call(session, {method: 'POST', body: {user: 'dora', ...body}, ip});
  await signup('dora', A, '4.4.4.4');
  assert.equal((await post({mode: 'recover', rauth: B})).status, 401);
  assert.equal((await post({mode: 'recover', rauth: A})).status, 401, 'password key must not work as recovery key');
  const r = await post({mode: 'recover', rauth: R});
  assert.equal(r.status, 200);
  assert.equal(r.body.rwrapped, RW);
  assert.equal(r.cookie, '', 'recover alone must not sign in');
  const NEW = 'd'.repeat(64), NW = 'N'.repeat(60);
  assert.equal((await post({mode: 'reset', rauth: B, auth: NEW, wrapped: NW})).status, 401);
  const reset = await post({mode: 'reset', rauth: R, auth: NEW, wrapped: NW});
  assert.equal(reset.status, 200);
  assert.ok(reset.cookie.startsWith('kd_session='));
  assert.equal((await post({mode: 'login', auth: A})).status, 401);
  const login = await post({mode: 'login', auth: NEW});
  assert.equal(login.body.wrapped, NW);
  assert.equal((await post({mode: 'recover', rauth: R})).body.rwrapped, RW, 'recovery code keeps working');
});

const post = (body, opts = {}) => call(session, {method: 'POST', ...opts, body});

test('change password needs the current one and signs out other devices', async () => {
  const laptop = (await signup('erin', A, '5.5.5.5')).cookie;
  const phone = (await post({mode: 'login', user: 'erin', auth: A}, {ip: '5.5.5.6'})).cookie;
  const NEW = 'e'.repeat(64), NW = 'E'.repeat(60);
  assert.equal((await post({mode: 'change', auth: A, newAuth: NEW, wrapped: NW})).status, 401, 'needs a session');
  assert.equal((await post({mode: 'change', auth: B, newAuth: NEW, wrapped: NW}, {cookie: laptop})).status, 403);
  const ch = await post({mode: 'change', auth: A, newAuth: NEW, wrapped: NW}, {cookie: laptop});
  assert.equal(ch.status, 200);
  assert.equal((await call(docs, {cookie: phone})).status, 401, 'other device signed out');
  assert.equal((await call(docs, {cookie: laptop})).status, 401, 'old cookie on this device replaced');
  assert.equal((await call(docs, {cookie: ch.cookie})).status, 200);
  assert.equal((await post({mode: 'login', user: 'erin', auth: A}, {ip: '5.5.5.7'})).status, 401);
  assert.equal((await post({mode: 'login', user: 'erin', auth: NEW}, {ip: '5.5.5.7'})).body.wrapped, NW);
});

test('delete account erases everything and old cookies cannot reach a reused username', async () => {
  const c = (await signup('finn', A, '6.6.6.6')).cookie;
  await call(docs, {method: 'PUT', cookie: c, body: {id: '7', data: 'Q0lQSEVS', image: 'SU1H'}});
  assert.equal((await post({mode: 'delete', auth: B}, {cookie: c})).status, 403);
  assert.equal((await post({mode: 'delete', auth: A})).status, 401);
  assert.equal((await post({mode: 'delete', auth: A}, {cookie: c})).status, 200);
  assert.ok(![...store.keys()].some(k => /finn/.test(k) && !k.startsWith('rl:')), 'no user, docs or image keys left');
  assert.equal((await call(docs, {cookie: c})).status, 401);
  assert.equal((await post({mode: 'login', user: 'finn', auth: A}, {ip: '6.6.6.7'})).status, 401);
  await signup('finn', B, '6.6.6.8');
  assert.equal((await call(docs, {cookie: c})).status, 401, 'deleted account cookie must not open the new account');
});
