// Client-side encryption. The password never leaves the browser: PBKDF2 turns it into
// an auth key (sent to the server as the login secret) and an AES-GCM key (kept in the browser).
const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const aes = raw => crypto.subtle.importKey('raw', fromB64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);

export const normalizeUser = u => String(u ?? '').trim().toLowerCase();

export async function deriveKeys(user, password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode('klardocs:v1:' + normalizeUser(user));
  const bits = new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000}, base, 512));
  return {auth: [...bits.subarray(0, 32)].map(b => b.toString(16).padStart(2, '0')).join(''), key: toB64(bits.subarray(32))};
}

export async function encrypt(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await aes(key), enc.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return toB64(out);
}

export async function decrypt(key, cipher) {
  const bytes = fromB64(cipher);
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.subarray(0, 12)}, await aes(key), bytes.subarray(12))));
}

// Documents are encrypted with a random data key, wrapped by the password key (and escrowed on the server for email resets).
export const randomKey = () => toB64(crypto.getRandomValues(new Uint8Array(32)));
