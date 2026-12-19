import {checkLogin, sessionCookie, clearCookie, sessionUser, send, readJson} from '../auth.js';

// GET: who am I · POST {user, pass}: sign in · DELETE: sign out
export default async function handler(req, res) {
  if (req.method === 'GET') {
    const user = sessionUser(req);
    return send(res, user ? 200 : 401, {user});
  }
  if (req.method === 'DELETE') return send(res, 200, {}, {'set-cookie': clearCookie()});
  if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});
  const {user, pass} = await readJson(req, 10_000).catch(() => ({}));
  if (!checkLogin(user, pass)) return send(res, 401, {error: 'Wrong username or password.'});
  send(res, 200, {user}, {'set-cookie': sessionCookie(user)});
}
