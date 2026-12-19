import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveKeys, encrypt, decrypt, randomKey} from './vault.js';

test('keys are deterministic per user+password and separate auth from encryption', async () => {
  const a = await deriveKeys(' Alice ', 'correct horse');
  assert.deepEqual(a, await deriveKeys('alice', 'correct horse'));
  assert.match(a.auth, /^[0-9a-f]{64}$/);
  assert.notEqual((await deriveKeys('alice', 'other pass')).auth, a.auth);
  assert.notEqual((await deriveKeys('bob', 'correct horse')).auth, a.auth);
  assert.ok(!a.key.includes(a.auth));
});

test('encrypt round-trips and fails with the wrong key', async () => {
  const {key} = await deriveKeys('alice', 'pw-1234567');
  const {key: other} = await deriveKeys('alice', 'pw-7654321');
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(300_000);
  const c = await encrypt(key, {title: 'Meldezettel', big});
  assert.match(c, /^[A-Za-z0-9+/=]+$/);
  assert.deepEqual(await decrypt(key, c), {title: 'Meldezettel', big});
  assert.notEqual(await encrypt(key, {title: 'Meldezettel', big}), c); // fresh IV each time
  await assert.rejects(decrypt(other, c));
});

test('data key re-wraps under a new password', async () => {
  const dek = randomKey();
  assert.match(dek, /^[A-Za-z0-9+/]{43}=$/);
  const doc = await encrypt(dek, {title: 'Residence permit'});
  const fresh = await deriveKeys('dora', 'new-password');
  assert.deepEqual(await decrypt(await decrypt(fresh.key, await encrypt(fresh.key, dek)), doc), {title: 'Residence permit'});
});
