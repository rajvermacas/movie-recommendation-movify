import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Ev = { t?: string; time?: string; type?: string; sessionId?: string; requestId?: string; details?: Record<string, unknown>; [k: string]: unknown };
const ts = (e: Ev) => e.t ?? (e.time as string) ?? '';
const isSlow = (d: Record<string, unknown> | undefined) => typeof d?.ms === 'number' && (d.ms as number) > 3000;
const isSlowServer = (e: Ev) => typeof e.ms === 'number' && (e.ms as number) > 3000;
const isErr = (e: Ev, d?: Record<string, unknown>) => (typeof e.status === 'number' && e.status >= 400) || (typeof d?.status === 'number' && (d.status as number) >= 400) || /error|failed|rejected/i.test(e.type ?? '') || Boolean(d?.error);

export function matchesServer(browserEvents: Ev[], serverEvents: Ev[]): Ev[] {
  const sessions = new Set(browserEvents.map((e) => e.sessionId).filter(Boolean));
  const requests = new Set(browserEvents.map((e) => (e.details?.requestId as string) ?? e.requestId).filter(Boolean));
  return serverEvents.filter((s) => sessions.has(s.sessionId ?? '') || requests.has(s.requestId ?? ''));
}

export function buildTimeline(browser: { events?: Ev[]; sessionId?: string } | Ev[], serverEvents: Ev[]): string[] {
  const bEvents: Ev[] = Array.isArray(browser) ? browser : (browser.events ?? []);
  const matched = matchesServer(bEvents, serverEvents);
  const merged = [
    ...bEvents.map((e) => ({ e, src: 'browser' })),
    ...matched.map((e) => ({ e, src: 'server' })),
  ].sort((a, b2) => ts(a.e).localeCompare(ts(b2.e)));
  const errors = merged.filter(({ e }) => isErr(e, e.details));
  const slow = merged.filter(({ e, src }) => isSlow(e.details) || (src === 'server' && isSlowServer(e)));
  const lines: string[] = [
    'Movify debug report (merged timeline)',
    `Browser events: ${bEvents.length} | Matched server events: ${matched.length} | Errors: ${errors.length} | Slow steps (>3000ms): ${slow.length}`,
    `Sessions: ${[...new Set(bEvents.map((e) => e.sessionId).filter(Boolean))].join(', ') || (Array.isArray(browser) ? '' : browser.sessionId ?? '')}`,
    '---',
  ];
  for (const { e, src } of merged) {
    const d = e.details ?? {};
    const flags = [isErr(e, d) ? 'ERROR' : '', isSlow(d) || (src === 'server' && isSlowServer(e)) ? 'SLOW' : ''].filter(Boolean).join(' ');
    const flat: Record<string, unknown> = { ...(src === 'server' ? Object.fromEntries(Object.entries(e).filter(([k]) => !['t', 'time', 'type', 'sessionId', 'requestId', 'details'].includes(k))) : {}), ...d };
    const det = Object.entries(flat).slice(0, 6).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v).slice(0, 80)}`).join(' ');
    lines.push(`${ts(e)} [${src}] ${e.type ?? '?'}${e.requestId ? ` req=${e.requestId}` : ''}${d.requestId ? ` req=${String(d.requestId)}` : ''} ${flags} ${det}`.trim());
  }
  return lines;
}

async function loadServer(dir: string): Promise<Ev[]> {
  const out: Ev[] = [];
  let names: string[] = [];
  try { names = (await readdir(dir)).filter((n) => /^movify-\d{4}-\d{2}-\d{2}(-\d+)?\.jsonl$/.test(n)).sort(); } catch { return out; }
  for (const n of names) {
    const text = await readFile(join(dir, n), 'utf8').catch(() => '');
    for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line) as Ev); } catch { /* skip bad line */ } }
  }
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('Usage: npm run debug:report -- <downloaded-file> [--logs dir]'); process.exit(2); }
  const logsIdx = args.indexOf('--logs');
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const logsDir = logsIdx >= 0 && args[logsIdx + 1] ? resolve(args[logsIdx + 1]) : resolve(scriptDir, '..', 'logs');
  const data = JSON.parse(await readFile(resolve(file), 'utf8')) as Ev & { events?: Ev[] };
  const server = await loadServer(logsDir);
  console.log(buildTimeline(data, server).join('\n'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
