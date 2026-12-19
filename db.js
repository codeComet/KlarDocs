// Upstash Redis over its REST API (no client library). Env names cover both the Vercel KV and Upstash integrations.
export async function redis(...commands) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const fail = () => Object.assign(new Error('Storage is unavailable. Try again in a moment.'), {status: 503});
  if (!url || !token) throw fail();
  const res = await fetch(`${url}/pipeline`, {method: 'POST', headers: {authorization: `Bearer ${token}`}, body: JSON.stringify(commands), signal: AbortSignal.timeout(10000)}).catch(() => null);
  const out = await res?.json().catch(() => null);
  if (!res?.ok || !Array.isArray(out) || out.some(r => r.error)) throw fail();
  return out.map(r => r.result);
}
