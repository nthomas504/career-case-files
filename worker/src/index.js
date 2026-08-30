/* Career case files — sync endpoint.
 *
 * One document per secret key. There is no account system and no user table:
 * the key IS the address. The raw key never lands in KV — the storage key is
 * its SHA-256, so a dump of the namespace does not hand anyone a credential.
 *
 * Routes
 *   GET    /doc   -> 200 { rev, doc } | 404 when nothing is stored yet
 *   PUT    /doc   -> 200 { rev }      | 409 { rev, doc } on a stale If-Match
 *   DELETE /doc   -> 200 { deleted: true }
 *
 * Auth: Authorization: Bearer <key>, minimum 32 characters.
 * Concurrency: If-Match carries the revision the client last saw. "*" forces.
 */

const MAX_BODY_BYTES = 1_000_000;
const MIN_KEY_LENGTH = 32;

function corsHeaders(env, request) {
  const allowed = (env.ALLOWED_ORIGIN || '*').trim();
  const origin = request.headers.get('Origin') || '';
  let value = '*';
  if (allowed !== '*') {
    const list = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    value = list.includes(origin) ? origin : list[0] || '*';
  }
  return {
    'Access-Control-Allow-Origin': value,
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(body, status, env, request, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(env, request),
      ...(extra || {})
    }
  });
}

async function storageKey(secret) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return 'doc:' + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }

    // A bare GET / is a liveness check, so a browser visit says something useful.
    if (url.pathname === '/' && request.method === 'GET') {
      return json({ service: 'career-case-files-sync', ok: true }, 200, env, request);
    }

    if (url.pathname !== '/doc') {
      return json({ error: 'Not found' }, 404, env, request);
    }

    if (!env.CASEFILES) {
      return json({ error: 'KV namespace CASEFILES is not bound' }, 500, env, request);
    }

    const secret = bearer(request);
    if (secret.length < MIN_KEY_LENGTH) {
      return json({ error: 'A Bearer key of at least ' + MIN_KEY_LENGTH + ' characters is required' },
        401, env, request);
    }
    const key = await storageKey(secret);

    if (request.method === 'GET') {
      const stored = await env.CASEFILES.get(key, 'json');
      if (!stored) return json({ error: 'No document stored for this key' }, 404, env, request);
      return json({ rev: stored.rev, doc: stored.doc }, 200, env, request, {
        'ETag': '"' + stored.rev + '"'
      });
    }

    if (request.method === 'PUT') {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return json({ error: 'Document too large' }, 413, env, request);
      }
      let doc;
      try {
        doc = JSON.parse(raw);
      } catch (e) {
        return json({ error: 'Body must be JSON' }, 400, env, request);
      }
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        return json({ error: 'Body must be a JSON object' }, 400, env, request);
      }

      const ifMatch = (request.headers.get('If-Match') || '').replace(/"/g, '').trim();
      const stored = await env.CASEFILES.get(key, 'json');
      const currentRev = stored ? stored.rev : 0;

      if (ifMatch !== '*' && Number(ifMatch) !== currentRev) {
        return json({ error: 'Revision mismatch', rev: currentRev, doc: stored ? stored.doc : null },
          409, env, request);
      }

      const nextRev = currentRev + 1;
      await env.CASEFILES.put(key, JSON.stringify({
        rev: nextRev,
        savedAt: new Date().toISOString(),
        doc
      }));
      return json({ rev: nextRev }, 200, env, request, { 'ETag': '"' + nextRev + '"' });
    }

    if (request.method === 'DELETE') {
      await env.CASEFILES.delete(key);
      return json({ deleted: true }, 200, env, request);
    }

    return json({ error: 'Method not allowed' }, 405, env, request);
  }
};
