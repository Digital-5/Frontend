// One process per device. Only its on-disk storage survives a cold restart.
import process from 'node:process';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join, resolve, dirname, sep } from 'node:path';
import { URL } from 'node:url';
import { compileFunction } from 'node:vm';
import { readFileSync, realpathSync } from 'node:fs';
import assert from 'node:assert/strict';
import { hostAdapters, observeFetch } from './host.mjs';

export function bootDevice(side, base, { dropResponse = false } = {}) {
  assert(['sender', 'recipient', 'replacement'].includes(side));
  const worker = fork(new URL(import.meta.url), [side, base, String(dropResponse)], {
    serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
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
      pending = { resolve, reject }; worker.send({ name, args });
    }); } finally { pending = null; }
  };
  return { call, close: async () => {
    if (closed) return;
    const exited = once(worker, 'exit');
    worker.kill('SIGKILL');
    await exited;
  } };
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
    assert(file.startsWith(join(root, 'src') + sep));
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

if (process.send) {
  const [side, base, dropResponse] = process.argv.slice(2);
  const home = resolve('devices', side);
  process.env.EXPO_PUBLIC_API_URL = base;
  const trace = observeFetch(base, dropResponse === 'true');
  const load = appModules(process.env.APP_FRONTEND, await hostAdapters(home));
  load('crypto/engine').fail('headless host'); // real engine's supported inline path -> core -> Signal library
  const messenger = load('service/Messenger');
  process.on('message', async ({ name, args }) => {
    try {
      const value = name === '$trace' ? trace : await messenger[name](...args);
      process.send({ value });
    } catch (e) { process.send({ error: true, status: Number.isInteger(e.status) ? e.status : undefined }); }
  });
}
