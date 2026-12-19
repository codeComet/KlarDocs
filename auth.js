import {createHmac, timingSafeEqual, randomBytes, scrypt as scryptCb} from 'node:crypto';
import {promisify} from 'node:util';
import {redis} from './db.js';

const scrypt = promisify(scryptCb);
export const USER_RE = /^[a-z0-9._-]{3,32}$/;
// The browser never sends the password: it sends a PBKDF2-derived auth key (see vault.js) and keeps the encryption key.
export const AUTH_RE = /^[0-9a-f]{64}$/;

// Signed cookie "<base64url user>.<sid>.<expiry>.<hmac>". sid lives in the user record and is rotated on every
// password change/reset, so old cookies die then; deleting the account kills them too (no record, no sid).
const COOKIE = 'kd_session';
const MAX_AGE = 7 * 86400;
const attrs = () => `Path=/; HttpOnly; SameSite=Lax${process.env.VERCEL ? '; Secure' : ''}`;
const sign = s => {
  if (!process.env.AUTH_SECRET) throw Object.assign(new Error('Sign-in is not configured on the server.'), {status: 503});
  return createHmac('sha256', process.env.AUTH_SECRET).update(s).digest('base64url');
};
const same = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
const newSid = () => randomBytes(12).toString('hex');
const hash = async (auth, salt) => (await scrypt(auth, salt, 32)).toString('hex');

// Record: hash of the password auth key and of the recovery auth key, plus the data key wrapped by each (ciphertext).
export async function register(user, {auth, wrapped, rauth, rwrapped}) {
  const salt = randomBytes(16).toString('hex'), rsalt = randomBytes(16).toString('hex');
  const rec = {salt, hash: await hash(auth, salt), wrapped, rsalt, rhash: await hash(rauth, rsalt), rwrapped, sid: newSid(), created: Date.now()};
  const [ok] = await redis(['SET', `user:${user}`, JSON.stringify(rec), 'NX']);
  return ok === 'OK' ? rec : null;
}

// Returns the user record when the secret matches its password (or recovery) hash, else null.
export async function verify(user, secret, recovery = false) {
  const [raw] = await redis(['GET', `user:${user}`]);
  const rec = raw ? JSON.parse(raw) : {};
  const [salt, expected] = recovery ? [rec.rsalt, rec.rhash] : [rec.salt, rec.hash];
  const ok = same(await hash(secret, salt || '00'), expected); // still hash on unknown users so timing doesn't reveal them
  return raw && ok ? rec : null;
}

// Returns the new record; its rotated sid signs out every other device.
export async function setPassword(user, rec, auth, wrapped) {
  const salt = randomBytes(16).toString('hex');
  const next = {...rec, salt, hash: await hash(auth, salt), wrapped, sid: newSid()};
  await redis(['SET', `user:${user}`, JSON.stringify(next)]);
  return next;
}

export async function deleteUser(user) {
  const [ids] = await redis(['HKEYS', `docs:${user}`]);
  await redis(['DEL', `user:${user}`, `docs:${user}`, ...ids.map(id => `img:${user}:${id}`)]);
}

// Fixed-window counter per client IP (Vercel sets x-forwarded-for) or per user.
export async function limited(req, kind, max, windowSec, who) {
  who ??= String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const key = `rl:${kind}:${who}`;
  const [n] = await redis(['INCR', key], ['EXPIRE', key, windowSec, 'NX']);
  return n > max;
}

export function sessionCookie(user, sid, now = Date.now()) {
  const value = `${Buffer.from(user).toString('base64url')}.${sid}.${Math.floor(now / 1000) + MAX_AGE}`;
  return `${COOKIE}=${value}.${sign(value)}; Max-Age=${MAX_AGE}; ${attrs()}`;
}

export const clearCookie = () => `${COOKIE}=; Max-Age=0; ${attrs()}`;

// Checks signature and expiry, then that the account still exists with the same sid. Returns {user, rec} or null.
export async function sessionUser(req, now = Date.now()) {
  if (!process.env.AUTH_SECRET) return null;
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)kd_session=([^;]+)/);
  const [u, sid, exp, sig] = m ? m[1].split('.') : [];
  if (!sig || !same(sig, sign(`${u}.${sid}.${exp}`)) || Number(exp) < now / 1000) return null;
  const user = Buffer.from(u, 'base64url').toString();
  const [raw] = await redis(['GET', `user:${user}`]);
  const rec = raw && JSON.parse(raw);
  return rec && same(rec.sid, sid) ? {user, rec} : null;
}

export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

// Our own errors carry a status; anything else is hidden behind a generic message.
export const sendError = (res, e) => send(res, e.status || 500, {error: e.status ? e.message : 'Something went wrong. Try again.'});

// Vercel pre-parses req.body; the Vite dev server hands over the raw stream.
export async function readJson(req, limit) {
  const tooBig = () => Object.assign(new Error('That upload is too large.'), {status: 413});
  const bad = () => Object.assign(new Error('Invalid request.'), {status: 400});
  if (req.body !== undefined) {
    if (typeof req.body !== 'string') return req.body ?? {};
    if (req.body.length > limit) throw tooBig();
    try { return JSON.parse(req.body); } catch { throw bad(); }
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw tooBig();
  }
  try { return JSON.parse(raw || '{}'); } catch { throw bad(); }
}
