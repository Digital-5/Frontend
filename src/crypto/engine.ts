// Client for the background crypto engine. Calls are queued until the hidden
// WebView (CryptoHost) reports ready; if it cannot start, calls fall back to
// running on the JS thread so the app keeps working.
import type { CryptoOps, OpName } from './core';

type Args<K extends OpName> = Parameters<CryptoOps[K]>[0];
type Result<K extends OpName> = Awaited<ReturnType<CryptoOps[K]>>;
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

const START_TIMEOUT_MS = 15000;

let nextId = 1;
const pending = new Map<number, Pending>();
let waiting: { id: number; payload: string }[] = [];
let sender: ((script: string) => void) | null = null;
let fallback = false;
let startTimer: ReturnType<typeof setTimeout> | null = null;

const script = (payload: string) => `window.__d5crypto(${JSON.stringify(payload)});true;`;

function runInline<K extends OpName>(op: K, args: Args<K>): Promise<Result<K>> {
  const { ops } = require('./core') as typeof import('./core');
  return (ops[op] as (a: Args<K>) => Promise<Result<K>>)(args);
}

function switchToInline(reason: string) {
  if (fallback) return;
  console.warn(`Crypto engine unavailable (${reason}); running crypto on the JS thread.`);
  fallback = true;
  const queued = waiting;
  waiting = [];
  const queuedIds = new Set(queued.map((item) => item.id));
  for (const [id, entry] of pending) {
    if (!queuedIds.has(id)) {
      pending.delete(id);
      entry.reject(new Error(`Crypto engine stopped: ${reason}`));
    }
  }
  for (const { id, payload } of queued) {
    const entry = pending.get(id);
    pending.delete(id);
    const { op, args } = JSON.parse(payload) as { op: OpName; args: never };
    runInline(op, args).then(entry?.resolve, entry?.reject);
  }
}

export function call<K extends OpName>(op: K, args: Args<K>): Promise<Result<K>> {
  if (fallback) return runInline(op, args);
  const id = nextId++;
  const payload = JSON.stringify({ id, op, args });
  return new Promise<Result<K>>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    if (sender) sender(script(payload));
    else {
      waiting.push({ id, payload });
      startTimer ??= setTimeout(() => switchToInline('did not start'), START_TIMEOUT_MS);
    }
  });
}

// --- Host wiring (used by CryptoHost) ---

export function attach(send: (script: string) => void) {
  sender = send;
  if (startTimer) clearTimeout(startTimer);
  startTimer = null;
  const queued = waiting;
  waiting = [];
  for (const { payload } of queued) send(script(payload));
}

export function receive(raw: string) {
  const message = JSON.parse(raw) as { id?: number; result?: unknown; error?: string };
  if (message.id === undefined) return;
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  if (message.error !== undefined) entry.reject(new Error(message.error));
  else entry.resolve(message.result);
}

// The WebView process died: in-flight calls are lost, new ones wait for the restart.
export function detach(reason: string) {
  sender = null;
  for (const [, entry] of pending) entry.reject(new Error(`Crypto engine stopped: ${reason}`));
  pending.clear();
  waiting = [];
}

export function fail(reason: string) {
  sender = null;
  switchToInline(reason);
}
