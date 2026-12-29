import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonlSink, isValidId, logContext, redactForLog, redactString, serverLog, setServerLogger, validOrNewId } from '../src/debugLog.ts';
import { buildTimeline } from '../scripts/debug-report.ts';

const SECRET = 'oc_sk_super_secret_123456';
describe('debug log', () => {
  it('validates ids', () => {
    assert.equal(isValidId('abc-123'), true);
    assert.equal(isValidId('bad id!'), false);
    assert.equal(isValidId(''), false);
    assert.equal(isValidId('x'.repeat(65)), false);
    assert.match(validOrNewId('bad id!'), /^[A-Za-z0-9-]{36}$/);
    assert.equal(validOrNewId('good-1'), 'good-1');
  });
  it('redacts fake keys in URL, header, error text and nested objects', () => {
    assert.ok(!redactString(`GET https://x/?api_key=${SECRET}&q=a`).includes(SECRET));
    assert.ok(!redactString(`Authorization: Bearer ${SECRET}`).includes(SECRET));
    assert.ok(!redactString(`failed ${SECRET} boom`).includes(SECRET));
    const out = redactForLog({ apiKey: SECRET, nested: { token: SECRET, deep: [{ password: 'hunter2secret' }] }, note: `key=${SECRET}` }, [SECRET]) as string;
    assert.ok(!JSON.stringify(out).includes(SECRET));
    assert.ok(!JSON.stringify(out).includes('hunter2secret'));
  });
  it('rotates at maxBytes and prunes only matching old files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'movify-log-'));
    await writeFile(join(dir, 'movify-2000-01-01.jsonl'), 'old\n');
    await writeFile(join(dir, 'keep.txt'), 'keep\n');
    const sink = new JsonlSink(dir, { maxBytes: 300, keepDays: 14 });
    setServerLogger(sink);
    await sink.prune();
    for (let i = 0; i < 30; i++) serverLog('request', { i, pad: 'x'.repeat(40) });
    await sink.flush();
    setServerLogger(null);
    const names = await readdir(dir);
    assert.ok(!names.includes('movify-2000-01-01.jsonl'));
    assert.ok(names.includes('keep.txt'));
    assert.ok(names.filter((n) => /^movify-\d{4}-\d{2}-\d{2}(-\d+)?\.jsonl$/.test(n)).length >= 2, names.join(','));
    const all = (await Promise.all(names.filter((n) => n.endsWith('.jsonl')).map((n) => readFile(join(dir, n), 'utf8')))).join('');
    assert.ok(!all.includes(SECRET));
  });
  it('carries ALS ids and merges a timeline by session/request', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'movify-log-'));
    const sink = new JsonlSink(dir, {});
    setServerLogger(sink);
    await logContext.run({ sessionId: 'sess-1', requestId: 'req-1' }, async () => { serverLog('upstream', { service: 'TMDB', status: 200, ms: 12 }); });
    await sink.flush(); setServerLogger(null);
    const file = (await readdir(dir)).find((n) => n.endsWith('.jsonl'))!;
    const serverEvents = (await readFile(join(dir, file), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(serverEvents[0].sessionId, 'sess-1');
    const lines = buildTimeline({ sessionId: 'sess-1', events: [
      { t: '2026-01-01T00:00:00.000Z', type: 'ui.click', sessionId: 'sess-1', details: { label: 'Poster' } },
      { t: '2026-01-01T00:00:01.000Z', type: 'api.failed', sessionId: 'sess-1', details: { requestId: 'req-1', status: 500, ms: 9999 } },
    ] }, serverEvents);
    assert.match(lines[0], /Movify debug report/);
    assert.ok(lines.some((l) => l.includes('upstream') && l.includes('server')));
    assert.ok(lines.some((l) => l.includes('ERROR') && l.includes('SLOW')));
  });
});
