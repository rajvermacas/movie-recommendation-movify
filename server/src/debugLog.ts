import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, rename, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export type LogContext = { sessionId: string; requestId: string };
export const logContext = new AsyncLocalStorage<LogContext>();
export const getLogContext = (): LogContext | undefined => logContext.getStore();

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
export function isValidId(v: unknown): v is string { return typeof v === 'string' && ID_RE.test(v); }
export function validOrNewId(v: unknown): string { return isValidId(v) ? v : randomUUID(); }
export const newId = (): string => randomUUID();

const SECRET_KEY_RE = /(api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|credential|cookie|session[-_]?key)/i;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC_RE = /\bBasic\s+[A-Za-z0-9._~+/=-]{4,}/gi;
const COOKIE_RE = /((?:^|[\s,;])cookie\s*[:=]\s*)(?:[^\s;,}=]+=[^;,}\s]*;?\s*)+/gi;
const KV_RE = /([A-Za-z0-9_-]*(?:api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|cookie)[A-Za-z0-9_-]*\s*[:=]\s*)([^\s&,;'"\]]{4,})/gi;
const URLQ_RE = /([?&][A-Za-z0-9_-]*(?:api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|cookie)[A-Za-z0-9_-]*=)([^&\s]{4,})/gi;

export function redactString(s: string, secrets: readonly string[] = []): string {
  let out = s;
  for (const secret of secrets) if (secret) out = out.split(secret).join('[REDACTED]');
  out = out.replace(BASIC_RE, 'Basic [REDACTED]').replace(BEARER_RE, 'Bearer [REDACTED]').replace(COOKIE_RE, '$1[REDACTED]').replace(URLQ_RE, '$1[REDACTED]').replace(KV_RE, '$1[REDACTED]');
  // Long opaque tokens in sk-... / oc_sk... shapes
  out = out.replace(/\b(?:oc_sk|sk|pk)[-_][A-Za-z0-9_-]{6,}/g, '[REDACTED]');
  return out.length > 800 ? out.slice(0, 800) + '…[truncated]' : out;
}

export function redactForLog(value: unknown, secrets: readonly string[] = [], depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value, secrets);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) return { name: value.name, message: redactString(value.message, secrets), stack: value.stack ? redactString(value.stack, secrets) : undefined };
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactForLog(v, secrets, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 80)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : redactForLog(v, secrets, depth + 1);
    }
    return out;
  }
  return redactString(String(value), secrets);
}
export const shortArgs = (v: unknown, secrets: readonly string[] = []): unknown => redactForLog(v, secrets);

export const LOG_FILE_RE = /^movify-\d{4}-\d{2}-\d{2}(-\d+)?\.jsonl$/;
export function logFileName(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `movify-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.jsonl`;
}
function fileDate(name: string): Date | null {
  const m = name.match(/^movify-(\d{4})-(\d{2})-(\d{2})/); if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export class JsonlSink {
  private queue: Promise<void> = Promise.resolve();
  private size = -1;
  private currentFile = '';
  private dirReady = false;
  readonly dir: string;
  private opts: { maxBytes?: number; keepDays?: number; secrets?: readonly string[] };
  constructor(dir: string, opts: { maxBytes?: number; keepDays?: number; secrets?: readonly string[] } = {}) { this.dir = dir; this.opts = opts; }
  get maxBytes() { return this.opts.maxBytes ?? 10 * 1024 * 1024; }
  get keepDays() { return this.opts.keepDays ?? 14; }
  private async ensure(): Promise<void> {
    if (!this.dirReady) { await mkdir(this.dir, { recursive: true }); this.dirReady = true; await this.prune().catch(() => {}); }
  }
  async prune(now = new Date()): Promise<void> {
    try {
      const names = await readdir(this.dir);
      const cutoff = now.getTime() - this.keepDays * 86400000;
      const { unlink } = await import('node:fs/promises');
      for (const name of names) {
        if (!LOG_FILE_RE.test(name)) continue;
        const d = fileDate(name); if (d && d.getTime() < cutoff) await unlink(join(this.dir, name)).catch(() => {});
      }
    } catch { /* never break requests */ }
  }
  async flush(): Promise<void> { await this.queue; }
  write(obj: Record<string, unknown>): void {
    try {
      const line = JSON.stringify(redactForLog(obj, this.opts.secrets ?? [])) + '\n';
      this.queue = this.queue.then(async () => {
        try {
          await this.ensure();
          let name = logFileName();
          if (name !== this.currentFile) { this.currentFile = name; this.size = -1; await this.prune().catch(() => {}); }
          if (this.size < 0) { try { this.size = (await stat(join(this.dir, name))).size; } catch { this.size = 0; } }
          if (this.size + line.length > this.maxBytes && this.size > 0) {
            let n = 2; let cand = name.replace('.jsonl', `-${n}.jsonl`);
            for (;;) { try { await stat(join(this.dir, cand)); n++; cand = name.replace('.jsonl', `-${n}.jsonl`); } catch { break; } }
            await rename(join(this.dir, name), join(this.dir, cand)).catch(() => {});
            this.size = 0; name = logFileName(); this.currentFile = name;
          }
          await appendFile(join(this.dir, name), line, 'utf8');
          this.size += Buffer.byteLength(line);
        } catch { /* logging failure never breaks a request */ }
      }).catch(() => {});
    } catch { /* ignore */ }
  }
}

let sink: JsonlSink | null = null;
export function initServerLogger(dir?: string, secrets: readonly string[] = []): JsonlSink | null {
  const d = dir ?? process.env.LOG_DIR;
  if (!d) return null;
  sink = new JsonlSink(resolve(d), { secrets });
  return sink;
}
export function getServerLogger(): JsonlSink | null { return sink; }
export function setServerLogger(s: JsonlSink | null): void { sink = s; }

export function serverLog(type: string, details: Record<string, unknown> = {}): void {
  const ctx = getLogContext();
  sink?.write({ t: new Date().toISOString(), type, sessionId: ctx?.sessionId, requestId: ctx?.requestId, ...details });
}
export const logServerEvent = serverLog;
