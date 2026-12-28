import { createHash, webcrypto } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
  decodePhoto, encodePhoto, escapePhotoText, unescapePhotoText, newPhotoId,
  openPhoto, PHOTO_PREFIX, MAX_PHOTO_CAPTION_LENGTH, normalizePhotoCaption,
  sealPhoto, type PhotoDescriptor,
} from '../src/service/PhotoProtocol';

// The app installs an RN getRandomValues polyfill at entry; use a real CSPRNG in Jest.
beforeAll(() => Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto }));

// Public, deterministic codec fixtures; never used to protect user data.
const fields: PhotoDescriptor = {
  v: 1, kind: 'photo', id: '00000000-0000-4000-8000-000000000001',
  transfer: '00000000-0000-4000-8000-000000000002', key: Buffer.alloc(32).toString('base64'),
  proof: 'ab'.repeat(32), expiresAt: 1900000000000,
};

test('the v1 encoder emits the canonical, reserved wire record', () => {
  const wire = encodePhoto(fields);
  expect(wire).toBe(PHOTO_PREFIX + JSON.stringify(fields));
  expect(decodePhoto(wire)).toEqual(fields);
  expect(decodePhoto(JSON.stringify(fields))).toBeNull();
});

test('rejects a duplicate version even when both values are valid and identical', () => {
  const wire = encodePhoto(fields);
  expect(decodePhoto(wire)).toEqual(fields);
  const json = wire.slice(PHOTO_PREFIX.length);
  const duplicate = '{"v":1,' + json.slice(1);
  expect(duplicate.match(/"v":1\b/g)).toHaveLength(2);
  expect(JSON.parse(duplicate)).toEqual(JSON.parse(json));
  expect(decodePhoto(PHOTO_PREFIX + duplicate)).toBeNull();
});

test('rejects unknown, ambiguous, noncanonical or out-of-range descriptor fields', () => {
  for (const changes of [
    { v: 2 }, { kind: 'image' }, { id: fields.id.replace('-4000', '-1000') },
    { transfer: fields.transfer.replace('-8000', '-0000') }, { id: fields.id + '\n' },
    { key: fields.key.slice(0, -1) }, { key: fields.key.slice(0, -2) + 'B=' },
    { proof: fields.proof.toUpperCase() }, { proof: fields.proof.slice(2) }, { proof: fields.proof + '\n' },
    { expiresAt: '123' }, { expiresAt: 1.1 }, { expiresAt: -1 }, { expiresAt: 2 ** 53 }, { extra: true },
  ]) {
    const bad = { ...fields, ...changes };
    expect(() => encodePhoto(bad as PhotoDescriptor)).toThrow();
    expect(decodePhoto(PHOTO_PREFIX + JSON.stringify(bad))).toBeNull();
  }
  const json = JSON.stringify(fields);
  for (const bad of [json.slice(0, -1), 'null', '[]', '{}', json + ' ', ' '.repeat(4096) + json]) {
    expect(decodePhoto(PHOTO_PREFIX + bad)).toBeNull();
  }
  const { id, ...rest } = fields;
  expect(encodePhoto({ ...rest, id })).toBe(PHOTO_PREFIX + json);
});

describe('photo descriptor captions', () => {
  test('omitting caption stays byte-for-byte identical to 7-key v1 wire format', () => {
    const wire = encodePhoto(fields);
    expect(Object.keys(JSON.parse(wire.slice(PHOTO_PREFIX.length)))).toHaveLength(7);
    expect(decodePhoto(wire)).toEqual(fields);
    expect('caption' in decodePhoto(wire)!).toBe(false);
  });

  test('normalizePhotoCaption trims and maps empty/whitespace-only to undefined', () => {
    expect(MAX_PHOTO_CAPTION_LENGTH).toBe(500);
    expect(normalizePhotoCaption(undefined)).toBeUndefined();
    expect(normalizePhotoCaption('')).toBeUndefined();
    expect(normalizePhotoCaption('   \n\t  ')).toBeUndefined();
    expect(normalizePhotoCaption('  Sunset over the lake  ')).toBe('Sunset over the lake');
  });

  test('round-trips captions including reserved prefixes and canonical key order', () => {
    for (const caption of [
      'Sunset',
      'Grüße 🌍',
      'D5:photo:{"v":1}',
      'D5:text:literal',
      'D5:reply:{"t":"hi"}',
      'a'.repeat(MAX_PHOTO_CAPTION_LENGTH),
      '\u0000'.repeat(MAX_PHOTO_CAPTION_LENGTH),
    ]) {
      const withCaption: PhotoDescriptor = { ...fields, caption };
      const wire = encodePhoto(withCaption);
      expect(decodePhoto(wire)).toEqual(withCaption);
      expect(Object.keys(JSON.parse(wire.slice(PHOTO_PREFIX.length)))).toEqual([
        'v', 'kind', 'id', 'transfer', 'key', 'proof', 'expiresAt', 'caption',
      ]);
    }
    const { caption: _c, ...base } = { ...fields, caption: 'First' };
    const reordered = { caption: 'First', ...base };
    expect(encodePhoto(reordered)).toBe(encodePhoto({ ...fields, caption: 'First' }));
    expect(decodePhoto(PHOTO_PREFIX + JSON.stringify(reordered))).toBeNull();
  });

  test('rejects duplicate caption keys and empty, whitespace-only, untrimmed, null, undefined, non-string or oversize captions', () => {
    const wire = encodePhoto({ ...fields, caption: 'Sunset' });
    const json = wire.slice(PHOTO_PREFIX.length);
    const duplicate = '{"caption":"Sunset",' + json.slice(1);
    expect(JSON.parse(duplicate)).toEqual(JSON.parse(json));
    expect(decodePhoto(PHOTO_PREFIX + duplicate)).toBeNull();

    expect(() => encodePhoto({ ...fields, caption: undefined } as unknown as PhotoDescriptor)).toThrow();
    for (const badCaption of ['', '   ', '\n\t ', ' hi', 'hi ', null, 123, true, {}, [], 'x'.repeat(MAX_PHOTO_CAPTION_LENGTH + 1)]) {
      const bad = { ...fields, caption: badCaption };
      expect(() => encodePhoto(bad as unknown as PhotoDescriptor)).toThrow();
      expect(decodePhoto(PHOTO_PREFIX + JSON.stringify(bad))).toBeNull();
    }
  });
});

test('user text is reversible and never dispatched as a record, including nested escapes', () => {
  const wire = encodePhoto(fields);
  for (const text of ['hello', '', PHOTO_PREFIX, wire, escapePhotoText(wire), escapePhotoText(escapePhotoText(wire))]) {
    const escaped = escapePhotoText(text);
    expect(decodePhoto(escaped)).toBeNull();
    expect(unescapePhotoText(escaped)).toBe(text);
  }
  expect(escapePhotoText('hello')).toBe('hello');
});

test('preview fallback never echoes raw reserved records, even malformed ones', () => {
  for (const raw of [encodePhoto(fields), PHOTO_PREFIX + fields.key, PHOTO_PREFIX + '{' + fields.proof]) {
    expect(unescapePhotoText(raw)).toBe('[Photo]');
  }
});

const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q=='; // 1×1 grayscale JPEG

const sender = 'alice';
const recipient = 'bob';
function seal(transfer = fields.transfer) {
  const { ciphertext, key, proof, receiptHash } = sealPhoto(jpeg, fields.id, transfer, sender, recipient);
  return { ciphertext, receiptHash, d: { ...fields, transfer, key, proof } };
}

test('issues CSPRNG UUIDv4 without randomUUID and fails closed without entropy', () => {
  const a = newPhotoId();
  expect(a).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  expect(newPhotoId()).not.toBe(a);
  const rng = jest.spyOn(webcrypto, 'getRandomValues').mockImplementation(() => { throw new Error('no entropy'); });
  try {
    expect(() => newPhotoId()).toThrow();
    expect(() => seal()).toThrow();
    expect(rng).toHaveBeenCalled();
  } finally { rng.mockRestore(); }
});

test('seals raw JPEG bytes and commits to the raw proof, not its hex spelling', () => {
  const { d, ciphertext, receiptHash } = seal();
  expect(ciphertext.byteLength).toBe(Buffer.from(jpeg, 'base64').length + 40);
  expect(d.proof).toMatch(/^[0-9a-f]{64}$/);
  expect(receiptHash).toBe(createHash('sha256').update(Buffer.from(d.proof, 'hex')).digest('hex'));
  expect(openPhoto(ciphertext, d, sender, recipient)).toBe(jpeg);
  expect(openPhoto(ciphertext, { ...d, caption: 'Sunset' }, sender, recipient)).toBe(jpeg);
});

test('authenticates nonce, body, tag and the unambiguous ordered context', () => {
  const { d, ciphertext } = seal();
  for (const index of [0, 24, ciphertext.length - 1]) {
    const changed = ciphertext.slice();
    changed[index] ^= 1;
    expect(() => openPhoto(changed, d, sender, recipient)).toThrow();
  }
  for (const [s, r] of [[recipient, sender], [sender + 'b', 'ob'], [sender, 'eve']]) {
    expect(() => openPhoto(ciphertext, d, s, r)).toThrow();
  }
  for (const patch of [{ id: newPhotoId() }, { transfer: newPhotoId() }, { proof: fields.proof }, { v: 2 }]) {
    expect(() => openPhoto(ciphertext, { ...d, ...patch } as PhotoDescriptor, sender, recipient)).toThrow();
  }
});

test('retry from the retained JPEG needs no expired key, ciphertext or proof', () => {
  const first = seal();
  const expired = { ...first.d, expiresAt: 1 };
  const retry = seal(newPhotoId());
  const repeated = seal(); // fresh randomness even if caller repeats identifiers
  for (const attempt of [retry, repeated]) {
    expect(attempt.d.key).not.toBe(expired.key);
    expect(attempt.d.proof).not.toBe(expired.proof);
    expect(attempt.ciphertext.subarray(0, 24)).not.toEqual(first.ciphertext.subarray(0, 24));
    expect(() => openPhoto(attempt.ciphertext, { ...attempt.d, key: expired.key }, sender, recipient)).toThrow();
    expect(openPhoto(attempt.ciphertext, attempt.d, sender, recipient)).toBe(jpeg);
  }
});

const image = Buffer.from(jpeg, 'base64');
const sof = image.indexOf(Buffer.from([0xff, 0xc0]));
function dimensions(width: number, height: number): Buffer {
  const changed = Buffer.from(image);
  changed.writeUInt16BE(height, sof + 5);
  changed.writeUInt16BE(width, sof + 7);
  return changed;
}
function wrap(bytes: Uint8Array) {
  // Independent v1 peer. A valid tag alone cannot make its plaintext safe to display.
  const { d } = seal();
  const key = Buffer.from(d.key, 'base64');
  const nonce = webcrypto.getRandomValues(new Uint8Array(24));
  const context = Buffer.from(JSON.stringify(['D5:photo', 1, sender, recipient, d.id, d.transfer, d.proof]));
  return { d, ciphertext: Buffer.concat([nonce, xchacha20poly1305(key, nonce, context).encrypt(bytes)]) };
}
function sealImage(text: string) { return sealPhoto(text, fields.id, fields.transfer, sender, recipient); }
function prefixed(segment: number[]) { return Buffer.concat([image.subarray(0, 2), Buffer.from(segment), image.subarray(2)]); }
function padded(size: number): Buffer {
  // Pad using bounded JPEG comment segments; padding is part of a legal JPEG, not trailing garbage.
  const parts = [image.subarray(0, 2)];
  for (let left = size - image.length; left > 0;) {
    const chunk = Buffer.alloc(Math.min(left, 60_000));
    chunk.set([0xff, 0xfe]); chunk.writeUInt16BE(chunk.length - 2, 2);
    parts.push(chunk); left -= chunk.length;
  }
  return Buffer.concat([...parts, image.subarray(2)]);
}

test('accepts baseline and multi-scan progressive JPEG, and an edge exactly 2048', () => {
  for (const bytes of [image, dimensions(2048, 2048), Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wgALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//aAAgBAQAAAAE//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oACAEBAAAAEH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==', 'base64')]) {
    const { d, ciphertext } = wrap(bytes);
    expect(openPhoto(ciphertext, d, sender, recipient)).toBe(bytes.toString('base64'));
  }
});

test('rejects invalid JPEG framing and unsafe dimensions on send AND after authenticating', () => {
  const frame = image.subarray(sof, sof + 13);
  const badSofLength = Buffer.from(image); badSofLength[sof + 3] -= 1;
  const badSosLength = Buffer.from(image); badSosLength[image.indexOf(Buffer.from([0xff, 0xda])) + 3] = 2;
  for (const bytes of [
    Buffer.from('not JPEG'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    dimensions(2049, 1), dimensions(1, 2049), dimensions(0, 1), dimensions(1, 0),
    image.subarray(0, -1), Buffer.concat([image, image]), badSofLength, badSosLength,
    prefixed([0xff, 0xe1, 0xff, 0xff]), prefixed([0xff, 0xfe, 0, 1]),
    prefixed([...frame]), // a first small frame must not hide a second frame
    Buffer.concat([image.subarray(0, -2), frame, image.subarray(-2)]),
    Buffer.concat([image.subarray(0, -2), Buffer.from([0xff, 0xdc, 0, 4, 0xff, 0xff]), image.subarray(-2)]),
  ]) {
    expect(() => sealImage(bytes.toString('base64'))).toThrow();
    const { d, ciphertext } = wrap(bytes);
    expect(() => openPhoto(ciphertext, d, sender, recipient)).toThrow();
  }
});

test('accepts only canonical padded standard JPEG base64', () => {
  // The one-byte final quantum has four unused bits. A permissive decoder ignores them.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const alias = jpeg.slice(0, -3) + alphabet[alphabet.indexOf(jpeg.at(-3)!) + 1] + '==';
  expect(Buffer.from(alias, 'base64')).toEqual(image);
  for (const bad of [jpeg + '\n', jpeg.slice(0, -2), jpeg.replace('/', '_'), jpeg + '====', alias, 'data:image/jpeg;base64,' + jpeg]) {
    expect(() => sealImage(bad)).toThrow();
  }
});

test('2 MiB includes the nonce and tag; enforce exact bounds before decryption', () => {
  const limit = 2 * 1024 * 1024;
  const largest = padded(limit - 40).toString('base64');
  const sealed = sealImage(largest);
  expect(sealed.ciphertext.length).toBe(limit);
  expect(openPhoto(sealed.ciphertext, { ...fields, key: sealed.key, proof: sealed.proof }, sender, recipient) === largest).toBe(true);
  expect(() => sealImage(padded(limit - 39).toString('base64'))).toThrow();
  const { d, ciphertext } = wrap(padded(limit - 39));
  expect(() => openPhoto(ciphertext, d, sender, recipient)).toThrow();
  for (const n of [0, 23, 39, 40]) expect(() => openPhoto(new Uint8Array(n), d, sender, recipient)).toThrow();
});

test('refuses the remote RN debugger where the installed RNG polyfill may use Math.random', () => {
  const environment = { __DEV__: true, navigator: { product: 'ReactNative' }, RN$Bridgeless: false, nativeCallSyncHook: undefined };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    for (const [k, value] of Object.entries(environment)) Object.defineProperty(globalThis, k, { configurable: true, value });
    expect(() => newPhotoId()).toThrow();
    expect(() => seal()).toThrow();
  } finally {
    for (const k of Object.keys(environment)) {
      const descriptor = (previous as PropertyDescriptorMap)[k];
      if (descriptor) Object.defineProperty(globalThis, k, descriptor);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});
