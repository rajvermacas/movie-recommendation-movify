import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchJson } from '../src/http.ts';

const reset = () => new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
const base = { url: 'https://api.themoviedb.org/3/x', allowedHost: 'api.themoviedb.org' };

test('GET reconnects after connection resets', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    if (calls < 4) throw reset();
    return Response.json({ ok: true });
  }) as typeof fetch;
  assert.deepEqual(await fetchJson({ ...base, fetchImpl }), { ok: true });
  assert.equal(calls, 4);
});

test('GET gives up after a bounded number of resets, and POST is never repeated', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    throw reset();
  }) as typeof fetch;
  await assert.rejects(fetchJson({ ...base, fetchImpl }), /did not answer/);
  assert.equal(calls, 6);
  calls = 0;
  await assert.rejects(fetchJson({ ...base, method: 'POST', body: {}, fetchImpl }), /did not answer/);
  assert.equal(calls, 1);
});
