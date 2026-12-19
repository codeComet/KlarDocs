import {createHmac, createHash, createCipheriv, createDecipheriv, timingSafeEqual, randomBytes, scrypt as scryptCb} from 'node:crypto';
import {promisify} from 'node:util';
import {redis} from './db.js';

const scrypt = promisify(scryptCb);
export const USER_RE = /^[a-z0-9._-]{3,32}$/;
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
// The browser never sends the password: it sends a PBKDF2-derived auth key (see vault.js) and keeps the encryption key.
export const AUTH_RE = /^[0-9a-f]{64}$/;
export const normalizeEmail = e => String(e ?? '').trim().toLowerCase();
// Key for "one account per email": drops +tags (name+x@ → name@), and for Gmail also dots and the googlemail alias,
// since those all reach the same inbox. The address as typed is still what we store and send to.
export function canonicalEmail(email) {
  let [local, domain] = normalizeEmail(email).split('@');
  local = local.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}
const PENDING_TTL = 86400; // unverified accounts (and their email claim) expire after a day

const fail = (status, message) => Object.assign(new Error(message), {status});
const secret = name => process.env[name] || (() => { throw fail(503, 'The server is not fully configured.'); })();

// Signed cookie "<base64url user>.<sid>.<expiry>.<hmac>". sid lives in the user record and is rotated on every
// password change/reset, so old cookies die then; deleting the account kills them too (no record, no sid).
const COOKIE = 'kd_session';
const MAX_AGE = 7 * 86400;
const attrs = () => `Path=/; HttpOnly; SameSite=Lax${process.env.VERCEL ? '; Secure' : ''}`;
const sign = s => createHmac('sha256', secret('AUTH_SECRET')).update(s).digest('base64url');
const same = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
const newSid = () => randomBytes(12).toString('hex');
const hash = async (auth, salt) => (await scrypt(auth, salt, 32)).toString('hex');
const sha = s => createHash('sha256').update(s).digest('hex');

// Server-held copy of the user's data key, sealed with ESCROW_SECRET, used only by the email password reset.
// Rotating ESCROW_SECRET breaks email resets for existing accounts.
const escrowKey = () => createHash('sha256').update(secret('ESCROW_SECRET')).digest();
export function seal(text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', escrowKey(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(b64) {
  const buf = Buffer.from(b64, 'base64'), d = createDecipheriv('aes-256-gcm', escrowKey(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

export const getUser = async user => {
  const [raw] = await redis(['GET', `user:${user}`]);
  return raw ? JSON.parse(raw) : null;
};

// Returns 'ok', 'email-taken' or 'user-taken'. The account stays pending (with a TTL) until the email is verified.
export async function register(user, {email, auth, wrapped, escrow}) {
  const emailKey = canonicalEmail(email);
  const [claimed] = await redis(['SET', `email:${emailKey}`, user, 'NX', 'EX', PENDING_TTL]);
  if (claimed !== 'OK') return 'email-taken';
  const salt = randomBytes(16).toString('hex');
  const rec = {email, emailKey, verified: false, salt, hash: await hash(auth, salt), wrapped, escrow: seal(escrow), sid: newSid(), created: Date.now()};
  const [ok] = await redis(['SET', `user:${user}`, JSON.stringify(rec), 'NX', 'EX', PENDING_TTL]);
  if (ok === 'OK') return 'ok';
  await redis(['DEL', `email:${emailKey}`]);
  return 'user-taken';
}

// Returns the user record when the auth key matches, else null.
export async function verify(user, auth) {
  const rec = await getUser(user);
  const ok = same(await hash(auth, rec?.salt || '00'), rec?.hash); // still hash on unknown users so timing doesn't reveal them
  return rec && ok ? rec : null;
}

export const userByEmail = async email => {
  const [user] = await redis(['GET', `email:${canonicalEmail(email)}`]);
  const rec = user && await getUser(user);
  return rec ? {user, rec} : null;
};

// Writing without EX also drops the pending TTL.
const save = (user, rec) => redis(['SET', `user:${user}`, JSON.stringify(rec)], ...(rec.verified ? [['PERSIST', `email:${rec.emailKey}`]] : []));

export async function markVerified(user) {
  const rec = await getUser(user);
  if (!rec) return false;
  await save(user, {...rec, verified: true});
  return true;
}

// Returns the new record; its rotated sid signs out every other device.
export async function setPassword(user, rec, auth, wrapped) {
  const salt = randomBytes(16).toString('hex');
  const next = {...rec, salt, hash: await hash(auth, salt), wrapped, sid: newSid()};
  await save(user, next);
  return next;
}

export async function deleteUser(user, rec) {
  const [ids] = await redis(['HKEYS', `docs:${user}`]);
  await redis(['DEL', `user:${user}`, `docs:${user}`, `email:${rec.emailKey}`, ...ids.map(id => `img:${user}:${id}`)]);
}

// Single-use email tokens; only their hash is stored.
export async function issueToken(kind, user, ttl) {
  const token = randomBytes(32).toString('base64url');
  await redis(['SET', `token:${kind}:${sha(token)}`, user, 'EX', ttl]);
  return token;
}
export async function readToken(kind, token, consume = false) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [user] = await redis([consume ? 'GETDEL' : 'GET', `token:${kind}:${sha(token)}`]);
  return user;
}

// Fixed-window counter per client IP (Vercel sets x-forwarded-for) or per user/email.
// count=false only checks the limit; count it later with limited(..., true) once the action succeeds.
export async function limited(req, kind, max, windowSec, who, count = true) {
  who ??= String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const key = `rl:${kind}:${who}`;
  if (!count) return Number((await redis(['GET', key]))[0] ?? 0) >= max;
  const [n] = await redis(['INCR', key], ['EXPIRE', key, windowSec, 'NX']);
  return n > max;
}

export function sessionCookie(user, sid, now = Date.now()) {
  const value = `${Buffer.from(user).toString('base64url')}.${sid}.${Math.floor(now / 1000) + MAX_AGE}`;
  return `${COOKIE}=${value}.${sign(value)}; Max-Age=${MAX_AGE}; ${attrs()}`;
}

export const clearCookie = () => `${COOKIE}=; Max-Age=0; ${attrs()}`;

// Checks signature and expiry, then that the verified account still exists with the same sid. Returns {user, rec} or null.
export async function sessionUser(req, now = Date.now()) {
  if (!process.env.AUTH_SECRET) return null;
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)kd_session=([^;]+)/);
  const [u, sid, exp, sig] = m ? m[1].split('.') : [];
  if (!sig || !same(sig, sign(`${u}.${sid}.${exp}`)) || Number(exp) < now / 1000) return null;
  const user = Buffer.from(u, 'base64url').toString();
  const rec = await getUser(user);
  return rec?.verified && same(rec.sid, sid) ? {user, rec} : null;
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
  const tooBig = () => fail(413, 'That upload is too large.');
  const bad = () => fail(400, 'Invalid request.');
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
