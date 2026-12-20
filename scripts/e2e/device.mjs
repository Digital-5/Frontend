// One worker = one JS runtime. Only the two on-disk directories survive terminate()/boot().
import process from 'node:process';
import { Worker, workerData, parentPort, isMainThread } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { join, resolve, dirname, sep } from 'node:path';
import { URL } from 'node:url';
import { compileFunction } from 'node:vm';
import { readFileSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { hostAdapters, observeFetch } from './host.mjs';

export async function bootDevice(side, base) {
  assert(['sender', 'recipient'].includes(side));
  const worker = new Worker(new URL(import.meta.url), { workerData: { side, base } });
  let pending, closed = false;
  const failed = () => pending?.reject(new Error('Worker stopped'));
  worker.on('error', failed); worker.on('exit', () => { closed = true; failed(); });
  worker.on('message', ({ value, error, status }) => {
    if (error) pending.reject(Object.assign(new Error('Device call failed'), { status }));
    else pending.resolve(value);
  });
  const call = async (name, ...args) => {
    assert(!pending && !closed, 'one operation per device at a time');
    try { return await new Promise((resolve, reject) => {
      pending = { resolve, reject }; worker.postMessage({ name, args });
    }); } finally { pending = null; }
  };
  return { call, close: async () => { if (!closed) { await worker.terminate(); closed = true; } } };
}

// Same TS/CommonJS resolution approach as ../ratchet-fixture.mjs,
// but no replacements for any relative app import or for the protocol library.
function appModules(root, adapters) {
  const require = createRequire(join(root, 'package.json'));
  const ts = require('typescript');
  assert.equal(realpathSync(require.resolve('signal-protocol-react-lib')), join(process.env.SIGNAL_LIB_DIR, 'dist/index.js'));
  const cache = new Map();
  function load(file) {
    file = resolve(file + '.ts');
    assert(file.startsWith(root + '/src/'));
    if (cache.has(file)) return cache.get(file);
    const exports = {}; cache.set(file, exports);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    compileFunction(outputText, ['require', 'exports'], { filename: file })(id => {
      if (id.startsWith('.')) return load(join(dirname(file), id));
      if (Object.hasOwn(adapters, id)) return adapters[id];
      return require(id);
    }, exports);
    return exports;
  }
  return name => load(join(root, 'src', name));
}

if (!isMainThread && parentPort && workerData?.side) {
  const { side, base } = workerData;
  const root = resolve('frontend'), home = resolve('devices', side);
  await mkdir(home, { recursive: true, mode: 0o700 });
  process.env.EXPO_PUBLIC_API_URL = base;
  const trace = observeFetch(base);
  const load = appModules(root, await hostAdapters(home + sep));
  load('crypto/engine').fail('headless host'); // real engine's supported inline path -> core -> pinned library
  const messenger = load('service/Messenger');
  parentPort.on('message', async ({ name, args }) => {
    try {
      const value = name === '$dropNextPostResponse' ? trace.arm() : name === '$trace' ? trace.snapshot() : await messenger[name](...args);
      parentPort.postMessage({ value });
    } catch (e) { parentPort.postMessage({ error: true, status: Number.isInteger(e.status) ? e.status : undefined }); }
  });
}
