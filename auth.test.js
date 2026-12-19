import test from 'node:test';
import assert from 'node:assert/strict';
import {checkLogin, sessionCookie, sessionUser} from './auth.js';

Object.assign(process.env, {DEMO_USER: 'demo', DEMO_PASS: 'pw', AUTH_SECRET: 'secret'});
const reqWith = cookie => ({headers: {cookie}});
const value = c => c.split(';')[0];

test('login checks both fields', () => {
  assert.equal(checkLogin('demo', 'pw'), true);
  assert.equal(checkLogin('demo', 'nope'), false);
  assert.equal(checkLogin('x', 'pw'), false);
  assert.equal(checkLogin(undefined, undefined), false);
});

test('session cookie round-trips and rejects tampering or expiry', () => {
  const c = value(sessionCookie('demo'));
  assert.equal(sessionUser(reqWith(c)), 'demo');
  assert.equal(sessionUser(reqWith('other=1; ' + c)), 'demo');
  assert.equal(sessionUser(reqWith(c.slice(0, -2) + 'xx')), null);
  assert.equal(sessionUser(reqWith(value(sessionCookie('admin')).replace(/^kd_session=[^.]+/, 'kd_session=' + Buffer.from('root').toString('base64url')))), null);
  assert.equal(sessionUser(reqWith(c), Date.now() + 8 * 86400e3), null);
  assert.equal(sessionUser(reqWith('')), null);
});
