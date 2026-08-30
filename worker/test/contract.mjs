import worker from '../src/index.js';

const store = new Map();
const env = {
  ALLOWED_ORIGIN: '*',
  CASEFILES: {
    async get(k, type) { const v = store.get(k); return v === undefined ? null : (type === 'json' ? JSON.parse(v) : v); },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); }
  }
};

const KEY = 'a'.repeat(48);
const OTHER = 'b'.repeat(48);
const url = 'https://w.example/doc';
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
const req = (method, opts = {}) => new Request(url, {
  method,
  headers: { Authorization: 'Bearer ' + (opts.key || KEY), ...(opts.headers || {}) },
  body: opts.body
});

console.log('worker contract');

let r = await worker.fetch(req('GET'), env);
check('GET with nothing stored -> 404', r.status === 404, r.status);

r = await worker.fetch(new Request(url, { method: 'GET', headers: { Authorization: 'Bearer short' } }), env);
check('short key -> 401', r.status === 401, r.status);

r = await worker.fetch(new Request(url, { method: 'GET' }), env);
check('no key -> 401', r.status === 401, r.status);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '0' }, body: JSON.stringify({ cases: [1] }) }), env);
let b = await r.json();
check('first PUT with If-Match 0 -> rev 1', r.status === 200 && b.rev === 1, [r.status, b]);

r = await worker.fetch(req('GET'), env);
b = await r.json();
check('GET returns rev + doc', r.status === 200 && b.rev === 1 && b.doc.cases.length === 1, b);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '0' }, body: JSON.stringify({ cases: [9] }) }), env);
b = await r.json();
check('stale If-Match -> 409 with server doc', r.status === 409 && b.rev === 1 && b.doc.cases[0] === 1, [r.status, b]);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '1' }, body: JSON.stringify({ cases: [1, 2] }) }), env);
b = await r.json();
check('correct If-Match -> rev 2', r.status === 200 && b.rev === 2, [r.status, b]);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '*' }, body: JSON.stringify({ cases: [7] }) }), env);
b = await r.json();
check('If-Match * force -> rev 3', r.status === 200 && b.rev === 3, [r.status, b]);

r = await worker.fetch(req('GET', { key: OTHER }), env);
check('different key sees nothing -> 404', r.status === 404, r.status);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '3' }, body: 'not json' }), env);
check('non-JSON body -> 400', r.status === 400, r.status);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '3' }, body: JSON.stringify([1, 2]) }), env);
check('array body -> 400', r.status === 400, r.status);

r = await worker.fetch(req('PUT', { headers: { 'If-Match': '3' }, body: JSON.stringify({ big: 'x'.repeat(1_100_000) }) }), env);
check('oversize body -> 413', r.status === 413, r.status);

r = await worker.fetch(new Request(url, { method: 'OPTIONS' }), env);
check('OPTIONS -> 204 + CORS', r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === '*', r.status);

r = await worker.fetch(new Request('https://w.example/nope', { method: 'GET' }), env);
check('unknown path -> 404', r.status === 404, r.status);

r = await worker.fetch(new Request('https://w.example/', { method: 'GET' }), env);
b = await r.json();
check('GET / -> liveness', r.status === 200 && b.ok === true, b);

r = await worker.fetch(req('POST', { body: '{}' }), env);
check('POST -> 405', r.status === 405, r.status);

r = await worker.fetch(req('DELETE'), env);
check('DELETE -> 200', r.status === 200, r.status);
r = await worker.fetch(req('GET'), env);
check('GET after DELETE -> 404', r.status === 404, r.status);

check('raw key never used as a storage key', ![...store.keys()].some(k => k.includes(KEY)), [...store.keys()]);

// scoped CORS
const scoped = { ...env, ALLOWED_ORIGIN: 'https://nthomas504.github.io' };
r = await worker.fetch(new Request('https://w.example/', { method: 'GET', headers: { Origin: 'https://evil.test' } }), scoped);
check('scoped CORS does not echo an unknown origin',
  r.headers.get('Access-Control-Allow-Origin') === 'https://nthomas504.github.io',
  r.headers.get('Access-Control-Allow-Origin'));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
