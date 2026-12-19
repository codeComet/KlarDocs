import {USER_RE, AUTH_RE, register, verify, setPassword, limited, sessionCookie, clearCookie, sessionUser, send, sendError, readJson} from '../auth.js';

const WRAPPED_RE = /^[A-Za-z0-9+/=]{40,400}$/;
const isAuth = v => typeof v === 'string' && AUTH_RE.test(v);
const isWrapped = v => typeof v === 'string' && WRAPPED_RE.test(v);

// GET: who am I · DELETE: sign out · POST {mode, user, ...}:
//   signup  {auth, wrapped, rauth, rwrapped} → session
//   login   {auth}                           → session + {wrapped}
//   recover {rauth}                          → {rwrapped} (no session; the browser unwraps the data key)
//   reset   {rauth, auth, wrapped}           → new password + session
export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const user = sessionUser(req);
      return send(res, user ? 200 : 401, {user});
    }
    if (req.method === 'DELETE') return send(res, 200, {}, {'set-cookie': clearCookie()});
    if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});

    const body = await readJson(req, 10_000);
    const user = String(body.user ?? '').trim().toLowerCase();
    const invalid = () => send(res, 400, {error: 'Enter a valid username and password.'});
    if (!USER_RE.test(user)) return invalid();
    const signIn = (extra = {}) => send(res, 200, {user, ...extra}, {'set-cookie': sessionCookie(user)});

    if (body.mode === 'signup') {
      if (![body.auth, body.rauth].every(isAuth) || ![body.wrapped, body.rwrapped].every(isWrapped)) return invalid();
      if (await limited(req, 'signup', 5, 3600)) return send(res, 429, {error: 'Too many new accounts from this network. Try again in an hour.'});
      if (!await register(user, body)) return send(res, 409, {error: 'That username is taken.'});
      return signIn();
    }

    if (body.mode === 'login') {
      if (!isAuth(body.auth)) return invalid();
      if (await limited(req, 'login', 20, 900) || await limited(req, 'login-user', 50, 3600, user)) return send(res, 429, {error: 'Too many sign-in attempts. Wait 15 minutes and try again.'});
      const rec = await verify(user, body.auth);
      return rec ? signIn({wrapped: rec.wrapped}) : send(res, 401, {error: 'Wrong username or password.'});
    }

    if (body.mode === 'recover' || body.mode === 'reset') {
      if (!isAuth(body.rauth) || (body.mode === 'reset' && (!isAuth(body.auth) || !isWrapped(body.wrapped)))) return invalid();
      if (await limited(req, 'recover', 10, 3600) || await limited(req, 'recover-user', 10, 3600, user)) return send(res, 429, {error: 'Too many recovery attempts. Try again in an hour.'});
      const rec = await verify(user, body.rauth, true);
      if (!rec) return send(res, 401, {error: 'That username and recovery code do not match.'});
      if (body.mode === 'recover') return send(res, 200, {rwrapped: rec.rwrapped});
      await setPassword(user, rec, body.auth, body.wrapped);
      return signIn();
    }

    send(res, 400, {error: 'Unknown request.'});
  } catch (e) {
    sendError(res, e);
  }
}
