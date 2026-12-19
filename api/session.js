import {USER_RE, AUTH_RE, register, verify, limited, sessionCookie, clearCookie, sessionUser, send, sendError, readJson} from '../auth.js';

// GET: who am I · POST {mode: 'signup'|'login', user, auth}: sign in · DELETE: sign out
export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const user = sessionUser(req);
      return send(res, user ? 200 : 401, {user});
    }
    if (req.method === 'DELETE') return send(res, 200, {}, {'set-cookie': clearCookie()});
    if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});
    const {mode, user: rawUser, auth} = await readJson(req, 10_000);
    const user = String(rawUser ?? '').trim().toLowerCase();
    if (!USER_RE.test(user) || typeof auth !== 'string' || !AUTH_RE.test(auth)) return send(res, 400, {error: 'Enter a valid username and password.'});
    if (mode === 'signup') {
      if (await limited(req, 'signup', 5, 3600)) return send(res, 429, {error: 'Too many new accounts from this network. Try again in an hour.'});
      if (!await register(user, auth)) return send(res, 409, {error: 'That username is taken.'});
    } else {
      if (await limited(req, 'login', 20, 900) || await limited(req, 'login-user', 50, 3600, user)) return send(res, 429, {error: 'Too many sign-in attempts. Wait 15 minutes and try again.'});
      if (!await verify(user, auth)) return send(res, 401, {error: 'Wrong username or password.'});
    }
    send(res, 200, {user}, {'set-cookie': sessionCookie(user)});
  } catch (e) {
    sendError(res, e);
  }
}
