import {sessionUser, send, sendError, readJson} from '../auth.js';
import {redis} from '../db.js';

// Stores only ciphertext produced in the browser (vault.js); the server cannot read documents, images or API keys.
const ID_RE = /^(\d{1,20}|settings)$/;
const CIPHER_RE = /^[A-Za-z0-9+/=]+$/;
const MAX_DOCS = 500, MAX_DATA = 100_000, MAX_IMAGE = 3_000_000;

export default async function handler(req, res) {
  try {
    const {user} = await sessionUser(req) ?? {};
    if (!user) return send(res, 401, {error: 'Please sign in again.'});
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const docsKey = `docs:${user}`, imgKey = `img:${user}:${id}`;
    if (id !== null && !ID_RE.test(id)) return send(res, 400, {error: 'Invalid document id.'});

    if (req.method === 'GET') {
      if (id) {
        const [image] = await redis(['GET', imgKey]);
        return image ? send(res, 200, {image}) : send(res, 404, {error: 'Image not found.'});
      }
      const [flat] = await redis(['HGETALL', docsKey]);
      const docs = {};
      for (let i = 0; i < flat.length; i += 2) docs[flat[i]] = flat[i + 1];
      return send(res, 200, {docs});
    }

    if (req.method === 'PUT') {
      const {id: putId, data, image} = await readJson(req, MAX_IMAGE + MAX_DATA + 1000);
      const ok = typeof putId === 'string' && ID_RE.test(putId) && typeof data === 'string' && data.length <= MAX_DATA && CIPHER_RE.test(data)
        && (image === undefined || (typeof image === 'string' && image.length <= MAX_IMAGE && CIPHER_RE.test(image)));
      if (!ok) return send(res, 400, {error: 'Invalid document.'});
      const [count, exists] = await redis(['HLEN', docsKey], ['HEXISTS', docsKey, putId]);
      if (!exists && count >= MAX_DOCS) return send(res, 409, {error: `You can store up to ${MAX_DOCS} documents. Delete some first.`});
      await redis(['HSET', docsKey, putId, data], ...(image ? [['SET', `img:${user}:${putId}`, image]] : []));
      return send(res, 200, {});
    }

    if (req.method === 'DELETE') {
      if (!id) return send(res, 400, {error: 'Missing document id.'});
      await redis(['HDEL', docsKey, id], ['DEL', imgKey]);
      return send(res, 200, {});
    }

    send(res, 405, {error: 'Method not allowed'});
  } catch (e) {
    sendError(res, e);
  }
}
