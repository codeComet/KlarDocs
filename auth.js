import {createHmac, timingSafeEqual} from 'node:crypto';

// Stateless session: signed cookie "<base64url user>.<expiry>.<hmac>", checked by every protected endpoint.
const COOKIE = 'kd_session';
const MAX_AGE = 7 * 86400;
const attrs = () => `Path=/; HttpOnly; SameSite=Lax${process.env.VERCEL ? '; Secure' : ''}`;
const sign = s => createHmac('sha256', process.env.AUTH_SECRET).update(s).digest('base64url');
const same = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};

// shortcut: one demo account from env (DEMO_USER/DEMO_PASS), no rate limit; replace with real user store before real users.
export function checkLogin(user, pass) {
  const {DEMO_USER, DEMO_PASS, AUTH_SECRET} = process.env;
  if (!DEMO_USER || !DEMO_PASS || !AUTH_SECRET) return false;
  const userOk = same(user, DEMO_USER), passOk = same(pass, DEMO_PASS);
  return userOk && passOk;
}

export function sessionCookie(user, now = Date.now()) {
  const value = `${Buffer.from(user).toString('base64url')}.${Math.floor(now / 1000) + MAX_AGE}`;
  return `${COOKIE}=${value}.${sign(value)}; Max-Age=${MAX_AGE}; ${attrs()}`;
}

export const clearCookie = () => `${COOKIE}=; Max-Age=0; ${attrs()}`;

export function sessionUser(req, now = Date.now()) {
  if (!process.env.AUTH_SECRET) return null;
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)kd_session=([^;]+)/);
  const [u, exp, sig] = m ? m[1].split('.') : [];
  if (!sig || !same(sig, sign(`${u}.${exp}`)) || Number(exp) < now / 1000) return null;
  return Buffer.from(u, 'base64url').toString();
}

export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

// Vercel pre-parses req.body; the Vite dev server hands over the raw stream.
export async function readJson(req, limit) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw Object.assign(new Error('Image is too large. Try a smaller photo.'), {status: 413});
  }
  return JSON.parse(raw);
}
