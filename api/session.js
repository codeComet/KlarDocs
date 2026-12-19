import {USER_RE, AUTH_RE, register, verify, setPassword, deleteUser, limited, sessionCookie, clearCookie, sessionUser, send, sendError, readJson} from '../auth.js';

const WRAPPED_RE = /^[A-Za-z0-9+/=]{40,400}$/;
const isAuth = v => typeof v === 'string' && AUTH_RE.test(v);
const isWrapped = v => typeof v === 'string' && WRAPPED_RE.test(v);

// GET: who am I · DELETE: sign out · POST {mode, user, ...}:
//   signup  {auth, wrapped, rauth, rwrapped} → session
//   login   {auth}                           → session + {wrapped}
//   recover {rauth}                          → {rwrapped} (no session; the browser unwraps the data key)
//   reset   {rauth, auth, wrapped}           → new password + session
//   change  {auth, newAuth, wrapped}         → new password, signed in (needs session; current password)
//   delete  {auth}                           → account and all documents erased (needs session; current password)
export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const {user} = await sessionUser(req) ?? {};
      return send(res, user ? 200 : 401, {user});
    }
    if (req.method === 'DELETE') return send(res, 200, {}, {'set-cookie': clearCookie()});
    if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});

    const body = await readJson(req, 10_000);

    if (body.mode === 'change' || body.mode === 'delete') {
      const {user} = await sessionUser(req) ?? {};
      if (!user) return send(res, 401, {error: 'Please sign in again.'});
      if (!isAuth(body.auth) || (body.mode === 'change' && (!isAuth(body.newAuth) || !isWrapped(body.wrapped)))) return send(res, 400, {error: 'Invalid request.'});
      if (await limited(req, 'confirm-user', 10, 900, user)) return send(res, 429, {error: 'Too many attempts. Wait 15 minutes and try again.'});
      const rec = await verify(user, body.auth);
      // 403, not 401: a wrong current password must not look like an expired session.
      if (!rec) return send(res, 403, {error: 'Your current password is not correct.'});
      if (body.mode === 'delete') {
        await deleteUser(user);
        return send(res, 200, {}, {'set-cookie': clearCookie()});
      }
      const next = await setPassword(user, rec, body.newAuth, body.wrapped);
      return send(res, 200, {user}, {'set-cookie': sessionCookie(user, next.sid)});
    }

    const user = String(body.user ?? '').trim().toLowerCase();
    const invalid = () => send(res, 400, {error: 'Enter a valid username and password.'});
    if (!USER_RE.test(user)) return invalid();
    const signIn = (rec, extra = {}) => send(res, 200, {user, ...extra}, {'set-cookie': sessionCookie(user, rec.sid)});

    if (body.mode === 'signup') {
      if (![body.auth, body.rauth].every(isAuth) || ![body.wrapped, body.rwrapped].every(isWrapped)) return invalid();
      if (await limited(req, 'signup', 5, 3600)) return send(res, 429, {error: 'Too many new accounts from this network. Try again in an hour.'});
      const rec = await register(user, body);
      return rec ? signIn(rec) : send(res, 409, {error: 'That username is taken.'});
    }

    if (body.mode === 'login') {
      if (!isAuth(body.auth)) return invalid();
      if (await limited(req, 'login', 20, 900) || await limited(req, 'login-user', 50, 3600, user)) return send(res, 429, {error: 'Too many sign-in attempts. Wait 15 minutes and try again.'});
      const rec = await verify(user, body.auth);
      return rec ? signIn(rec, {wrapped: rec.wrapped}) : send(res, 401, {error: 'Wrong username or password.'});
    }

    if (body.mode === 'recover' || body.mode === 'reset') {
      if (!isAuth(body.rauth) || (body.mode === 'reset' && (!isAuth(body.auth) || !isWrapped(body.wrapped)))) return invalid();
      if (await limited(req, 'recover', 10, 3600) || await limited(req, 'recover-user', 10, 3600, user)) return send(res, 429, {error: 'Too many recovery attempts. Try again in an hour.'});
      const rec = await verify(user, body.rauth, true);
      if (!rec) return send(res, 401, {error: 'That username and recovery code do not match.'});
      if (body.mode === 'recover') return send(res, 200, {rwrapped: rec.rwrapped});
      return signIn(await setPassword(user, rec, body.auth, body.wrapped));
    }

    send(res, 400, {error: 'Unknown request.'});
  } catch (e) {
    sendError(res, e);
  }
}
