import { mkdir, readFile, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { URL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export async function hostAdapters(home) {
  const documents = join(home, 'documents'), secure = join(home, 'secure');
  for (const dir of [documents, secure]) await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path => { const full = resolve(path); assert(full.startsWith(documents + sep)); return full; };
  const item = key => { assert.match(key, /^[a-zA-Z0-9._-]+$/); assert(key !== '.' && key !== '..'); return join(secure, key); };
  const missing = (e, fallback) => { if (e.code === 'ENOENT') return fallback; throw e; };
  return {
    'expo-secure-store': {
      getItemAsync: k => readFile(item(k), 'utf8').catch(e => missing(e, null)),
      setItemAsync: (k, v) => writeFile(item(k), v, { mode: 0o600 }),
      deleteItemAsync: k => rm(item(k), { force: true }),
    },
    'expo-file-system/legacy': {
      documentDirectory: documents + sep,
      getInfoAsync: async p => ({ exists: await stat(file(p)).then(() => true, e => missing(e, false)) }),
      makeDirectoryAsync: (p, opts) => mkdir(file(p), { recursive: !!opts.intermediates }),
      readDirectoryAsync: p => readdir(file(p)), readAsStringAsync: p => readFile(file(p), 'utf8'),
      writeAsStringAsync: (p, v) => writeFile(file(p), v, { mode: 0o600 }),
      deleteAsync: (p, opts) => rm(file(p), { recursive: true, force: !!opts.idempotent }),
    },
    'react-native': { Platform: { OS: 'android' } },
    'expo/fetch': { fetch: globalThis.fetch },
  };
}

// Observe only requests that the real app made. Never generate a request or response.
// No token, body, ciphertext, key, or wire digest is logged or written to evidence.
export function observeFetch(base) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/api\/v1$/);
  const fetch = globalThis.fetch, posts = [], inboxes = [], acks = [];
  let armed = false;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, new URL(base).origin); assert(url.href.startsWith(base + '/'));
    const path = url.pathname.slice('/api/v1'.length);
    const res = await fetch(url, { ...options, redirect: 'error' });
    if (path === '/messages' && options.method === 'POST') {
      const headers = new globalThis.Headers(options.headers), key = headers.get('idempotency-key'), created = headers.get('x-message-created-at');
      const signature = createHash('sha256').update(JSON.stringify([options.body, key, created])).digest('hex');
      const dropped = armed && res.status === 201;
      const envelope = res.ok ? await (dropped ? res : res.clone()).json() : null;
      posts.push({ type: JSON.parse(options.body).type, keyed: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key) && /^\d+$/.test(created),
        signature, id: envelope?.id, status: res.status, dropped });
      if (dropped) { armed = false; throw new TypeError('Injected response loss'); }
    } else if (path === '/messages' && options.method === 'GET' && res.ok) {
      inboxes.push((await res.clone().json()).map(e => e.id));
    } else if (options.method === 'DELETE' && /^\/messages\/\d+$/.test(path)) {
      acks.push([Number(path.split('/').at(-1)), res.status]);
    }
    return res;
  };
  return { arm: () => { assert(!armed); armed = true; }, snapshot: () => ({ posts, inboxes, acks }) };
}
