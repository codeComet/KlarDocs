import {USER_RE, AUTH_RE, EMAIL_RE, normalizeEmail, register, verify, getUser, userByEmail, markVerified, setPassword, deleteUser, unseal,
  issueToken, readToken, limited, sessionCookie, clearCookie, sessionUser, send, sendError, readJson} from '../auth.js';
import {sendEmail, appUrl} from '../mail.js';

const WRAPPED_RE = /^[A-Za-z0-9+/=]{40,400}$/;
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/; // base64 of the 32-byte data key
const isAuth = v => typeof v === 'string' && AUTH_RE.test(v);
const isWrapped = v => typeof v === 'string' && WRAPPED_RE.test(v);

async function sendVerification(user, email) {
  const token = await issueToken('verify', user, 86400);
  await sendEmail(email, 'Confirm your KlarDocs email',
    `Hi ${user},\n\nConfirm your email to finish creating your KlarDocs account:\n${appUrl()}/?verify=${token}\n\nThe link works for 24 hours. If you didn't sign up, ignore this email and the account will be removed.\n`);
}

// GET: who am I · DELETE: sign out · POST {mode, ...}:
//   signup    {user, email, auth, wrapped, escrow} → verification email (no session until verified)
//   verify    {token}                              → email confirmed
//   login     {user, auth}                         → session + {wrapped}; unverified → resend link, 403
//   forgot    {email}                              → reset email if the account exists (same answer either way)
//   reset-key {token}                              → {user, key}: the escrowed data key, so the browser can re-wrap it
//   reset     {token, auth, wrapped}               → new password + session
//   change    {auth, newAuth, wrapped}             → new password (needs session + current password)
//   delete    {auth}                               → account and all documents erased (needs session + current password)
export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const {user} = await sessionUser(req) ?? {};
      return send(res, user ? 200 : 401, {user});
    }
    if (req.method === 'DELETE') return send(res, 200, {}, {'set-cookie': clearCookie()});
    if (req.method !== 'POST') return send(res, 405, {error: 'Method not allowed'});

    const body = await readJson(req, 10_000);
    const signIn = (user, rec, extra = {}) => send(res, 200, {user, ...extra}, {'set-cookie': sessionCookie(user, rec.sid)});

    if (body.mode === 'change' || body.mode === 'delete') {
      const {user} = await sessionUser(req) ?? {};
      if (!user) return send(res, 401, {error: 'Please sign in again.'});
      if (!isAuth(body.auth) || (body.mode === 'change' && (!isAuth(body.newAuth) || !isWrapped(body.wrapped)))) return send(res, 400, {error: 'Invalid request.'});
      if (await limited(req, 'confirm-user', 10, 900, user)) return send(res, 429, {error: 'Too many attempts. Wait 15 minutes and try again.'});
      const rec = await verify(user, body.auth);
      // 403, not 401: a wrong current password must not look like an expired session.
      if (!rec) return send(res, 403, {error: 'Your current password is not correct.'});
      if (body.mode === 'delete') {
        await deleteUser(user, rec);
        return send(res, 200, {}, {'set-cookie': clearCookie()});
      }
      return signIn(user, await setPassword(user, rec, body.newAuth, body.wrapped));
    }

    if (body.mode === 'verify') {
      if (await limited(req, 'token', 30, 3600)) return send(res, 429, {error: 'Too many attempts. Try again later.'});
      const user = await readToken('verify', body.token, true);
      if (!user || !await markVerified(user)) return send(res, 400, {error: 'This confirmation link is invalid or expired. Sign in to get a new one.'});
      return send(res, 200, {user});
    }

    if (body.mode === 'forgot') {
      const email = normalizeEmail(body.email);
      if (!EMAIL_RE.test(email)) return send(res, 400, {error: 'Enter a valid email address.'});
      if (await limited(req, 'forgot', 10, 3600) || await limited(req, 'forgot-email', 3, 3600, email)) return send(res, 429, {error: 'Too many reset requests. Try again in an hour.'});
      const found = await userByEmail(email);
      if (found?.rec.verified) {
        const token = await issueToken('reset', found.user, 3600);
        await sendEmail(found.rec.email, 'Reset your KlarDocs password',
          `Hi ${found.user},\n\nSomeone asked to reset your KlarDocs password. Choose a new one here:\n${appUrl()}/?reset=${token}\n\nThe link works for 1 hour. Your documents stay as they are. If this wasn't you, ignore this email.\n`);
      }
      return send(res, 200, {sent: true});
    }

    if (body.mode === 'reset-key' || body.mode === 'reset') {
      if (await limited(req, 'token', 30, 3600)) return send(res, 429, {error: 'Too many attempts. Try again later.'});
      if (body.mode === 'reset' && (!isAuth(body.auth) || !isWrapped(body.wrapped))) return send(res, 400, {error: 'Invalid request.'});
      const user = await readToken('reset', body.token, body.mode === 'reset');
      const rec = user && await getUser(user);
      if (!rec?.verified) return send(res, 400, {error: 'This reset link is invalid or expired. Request a new one.'});
      if (body.mode === 'reset-key') return send(res, 200, {user, key: unseal(rec.escrow)});
      return signIn(user, await setPassword(user, rec, body.auth, body.wrapped));
    }

    const user = String(body.user ?? '').trim().toLowerCase();
    if (!USER_RE.test(user) || !isAuth(body.auth)) return send(res, 400, {error: 'Enter a valid username and password.'});

    if (body.mode === 'signup') {
      const email = normalizeEmail(body.email);
      if (!EMAIL_RE.test(email) || email.length > 254) return send(res, 400, {error: 'Enter a valid email address.'});
      if (!isWrapped(body.wrapped) || typeof body.escrow !== 'string' || !KEY_RE.test(body.escrow)) return send(res, 400, {error: 'Invalid request.'});
      // Only successful sign-ups count, so a taken username or email doesn't use up the limit.
      if (await limited(req, 'signup', 5, 3600, undefined, false)) return send(res, 429, {error: 'Too many new accounts from this network. Try again in an hour.'});
      // Check before reserving the username and email, so a missing mail setup can't leave them claimed for a day.
      if (!process.env.RESEND_API_KEY) return send(res, 503, {error: 'Sign-up is temporarily unavailable. Try again later.'});
      const result = await register(user, {...body, email});
      if (result === 'email-taken') return send(res, 409, {error: 'An account with this email already exists. Sign in, or use “Forgot password?”.'});
      if (result === 'user-taken') return send(res, 409, {error: 'That username is taken.'});
      await limited(req, 'signup', 5, 3600);
      await sendVerification(user, email);
      return send(res, 200, {verify: true, email});
    }

    if (body.mode === 'login') {
      if (await limited(req, 'login', 20, 900) || await limited(req, 'login-user', 50, 3600, user)) return send(res, 429, {error: 'Too many sign-in attempts. Wait 15 minutes and try again.'});
      const rec = await verify(user, body.auth);
      if (!rec) return send(res, 401, {error: 'Wrong username or password.'});
      if (!rec.verified) {
        if (!await limited(req, 'resend', 3, 3600, user)) await sendVerification(user, rec.email);
        return send(res, 403, {error: `Confirm your email first. We sent a link to ${rec.email}.`});
      }
      return signIn(user, rec, {wrapped: rec.wrapped});
    }

    send(res, 400, {error: 'Unknown request.'});
  } catch (e) {
    sendError(res, e);
  }
}
