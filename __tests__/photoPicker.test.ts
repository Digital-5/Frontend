import { pickChatPhoto } from '../src/views/photoPicker';
import * as Picker from 'expo-image-picker';
import { ImageManipulator } from 'expo-image-manipulator';
import * as FS from 'expo-file-system/legacy';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: jest.fn() }, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/', getInfoAsync: jest.fn(), readAsStringAsync: jest.fn(),
  EncodingType: { Base64: 'base64' }, deleteAsync: jest.fn(),
}));

const source = 'file:///cache/ImagePicker/raw.jpg';
const asset = { uri: source, type: 'image' as const, width: 3000, height: 4000, fileSize: 1 };
const choose = (overrides: Partial<Picker.ImagePickerAsset> = {}) =>
  jest.mocked(Picker.launchImageLibraryAsync).mockResolvedValue({ canceled: false, assets: [{ ...asset, ...overrides }] });
const limit = 2 * 1024 * 1024 - 40;
const encoded = 'file:///cache/ImageManipulator/new.jpg';
const render = { width: 1536, height: 2048, saveAsync: jest.fn(), release: jest.fn() };
const context = { resize: jest.fn(), renderAsync: jest.fn(), release: jest.fn() };
const stat = (size: number) => ({ exists: true as const, size, isDirectory: false, uri: encoded, modificationTime: 1 });

beforeEach(() => {
  jest.resetAllMocks();
  choose();
  jest.mocked(ImageManipulator.manipulate).mockReturnValue(context as unknown as ReturnType<typeof ImageManipulator.manipulate>);
  context.renderAsync.mockResolvedValue(render);
  render.saveAsync.mockResolvedValue({ uri: encoded, width: render.width, height: render.height });
  jest.mocked(FS.getInfoAsync).mockResolvedValue(stat(3));
  jest.mocked(FS.readAsStringAsync).mockResolvedValue('/9j/');
});

test('sends only a resized, newly encoded gallery JPEG and disposes both cache files and native references', async () => {
  await expect(pickChatPhoto()).resolves.toBe('/9j/');
  expect(Picker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['images'], base64: false, exif: false }));
  expect(context.resize).toHaveBeenCalledWith({ height: 2048 });
  expect(render.saveAsync).toHaveBeenCalledWith(expect.objectContaining({ format: 'jpeg' }));
  expect(FS.readAsStringAsync).toHaveBeenCalledWith(encoded, { encoding: 'base64' });
  for (const uri of [source, encoded]) expect(FS.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
  expect(context.release).toHaveBeenCalledTimes(1);
  expect(render.release).toHaveBeenCalledTimes(1);
});
test('rejects one byte over the budget, without reading it into JS; accepts exactly the limit', async () => {
  const jpeg = Buffer.alloc(limit, 0xff).toString('base64');
  jest.mocked(FS.getInfoAsync).mockResolvedValueOnce(stat(limit + 1)).mockResolvedValueOnce(stat(limit));
  jest.mocked(FS.readAsStringAsync).mockResolvedValue(jpeg);
  expect(await pickChatPhoto()).toBe(jpeg);
  expect(render.saveAsync).toHaveBeenCalledTimes(2);
  expect(FS.readAsStringAsync).toHaveBeenCalledTimes(1);
});

test('does not send an oversized or missing encode, even when the picker claims a tiny original', async () => {
  jest.mocked(FS.getInfoAsync).mockResolvedValue(stat(limit + 1));
  await expect(pickChatPhoto()).rejects.toThrow();
  expect(FS.readAsStringAsync).not.toHaveBeenCalled();
  expect(context.resize.mock.calls.some(([size]) => size.height < 2048)).toBe(true);
  expect(FS.deleteAsync).toHaveBeenCalledTimes(render.saveAsync.mock.calls.length + 1);
  expect(render.release.mock.calls.length).toBe(context.renderAsync.mock.calls.length);
  expect(context.release).toHaveBeenCalledTimes(1);
});

test('refuses an encode with unexpectedly large dimensions or mismatching bytes', async () => {
  render.saveAsync.mockResolvedValueOnce({ uri: encoded, width: 2049, height: 300 });
  jest.mocked(FS.readAsStringAsync).mockResolvedValue('');
  await expect(pickChatPhoto()).rejects.toThrow();
  expect(FS.deleteAsync).toHaveBeenCalledWith(source, { idempotent: true });
});
test.each(['video', 'livePhoto', 'pairedVideo'] as const)('rejects %s instead of sending its original', async (type) => {
  choose({ type, base64: 'original' });
  await expect(pickChatPhoto()).rejects.toThrow();
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  expect(FS.deleteAsync).toHaveBeenCalledWith(source, { idempotent: true });
});

test('cancel is a no-op; denial is identifiable without requesting broader permission', async () => {
  jest.mocked(Picker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: true, assets: null })
    .mockRejectedValueOnce({ code: 'E_NO_LIBRARY_PERMISSION' });
  await expect(pickChatPhoto()).resolves.toBeNull();
  await expect(pickChatPhoto()).rejects.toThrow(/access to the selected photo/i);
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test.each(['content://gallery/123', 'file:///photos/user.jpg', 'file:///cache/ImagePicker/../user.jpg'])(
  'does not delete a non-picker file on encoder failure: %s', async (uri) => {
    choose({ uri });
    render.saveAsync.mockRejectedValue(new Error('encoder failed'));
    await expect(pickChatPhoto()).rejects.toThrow();
    expect(FS.deleteAsync).not.toHaveBeenCalled();
    expect(render.release).toHaveBeenCalledTimes(1);
    expect(context.release).toHaveBeenCalledTimes(1);
  },
);

test('web measures the encoded base64 (including padding) and revokes all Expo blob URLs', async () => {
  choose({ uri: 'blob:chosen' });
  const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  context.renderAsync.mockResolvedValue({ ...render, uri: 'blob:rendered' });
  render.saveAsync.mockImplementation(async ({ base64 }) => ({
    uri: 'blob:jpeg', width: 800, height: 600, base64: base64 ? '/9g=' : undefined,
  }));
  try {
    await expect(pickChatPhoto()).resolves.toBe('/9g=');
    expect(revoke.mock.calls.flat().sort()).toEqual(['blob:chosen', 'blob:jpeg', 'blob:rendered']);
    expect(FS.deleteAsync).not.toHaveBeenCalled();
  } finally { revoke.mockRestore(); }
});

describe('web DOM file picker non-image and lifecycle handling', () => {
  type FakeFile = { type: string; name: string; size: number };
  type FakeInput = {
    style: Record<string, string>;
    attrs: Record<string, string>;
    files: FakeFile[] | null;
    parentNode: FakeBody | null;
    listeners: Map<string, Set<() => void>>;
    setAttribute: (k: string, v: string) => void;
    addEventListener: (event: string, cb: () => void) => void;
    removeEventListener: (event: string, cb: () => void) => void;
    click: jest.Mock;
    emit: (event: string) => void;
  };
  type FakeBody = {
    children: FakeInput[];
    appendChild: (node: FakeInput) => FakeInput;
    removeChild: (node: FakeInput) => FakeInput;
  };

  function setupWebDom(onClick: (input: FakeInput) => void) {
    const body: FakeBody = {
      children: [],
      appendChild(node) {
        node.parentNode = body;
        body.children.push(node);
        return node;
      },
      removeChild(node) {
        const idx = body.children.indexOf(node);
        if (idx >= 0) body.children.splice(idx, 1);
        node.parentNode = null;
        return node;
      },
    };
    let lastInput: FakeInput | null = null;
    const createElement = jest.fn(() => {
      const input: FakeInput = {
        style: {},
        attrs: {},
        files: null,
        parentNode: null,
        listeners: new Map(),
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        addEventListener(event, cb) {
          let set = this.listeners.get(event);
          if (!set) {
            set = new Set();
            this.listeners.set(event, set);
          }
          set.add(cb);
        },
        removeEventListener(event, cb) {
          this.listeners.get(event)?.delete(cb);
        },
        click: jest.fn(() => onClick(input)),
        emit(event) {
          for (const cb of [...(this.listeners.get(event) ?? [])]) cb();
        },
      };
      lastInput = input;
      return input;
    });
    const prevDocument = (globalThis as Record<string, unknown>).document;
    const prevImage = (globalThis as Record<string, unknown>).Image;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { createElement, body },
    });
    const createObjectURL = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:web-picked');
    const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return {
      body,
      getLastInput: () => lastInput,
      createObjectURL,
      revokeObjectURL,
      setImageBehavior: (behavior: 'load' | 'error') => {
        class FakeImage {
          naturalWidth = 800;
          naturalHeight = 600;
          width = 800;
          height = 600;
          onload: (() => void) | null = null;
          onerror: (() => void) | null = null;
          set src(_val: string) {
            queueMicrotask(() => {
              if (behavior === 'load') this.onload?.();
              else this.onerror?.();
            });
          }
        }
        Object.defineProperty(globalThis, 'Image', {
          configurable: true,
          writable: true,
          value: FakeImage,
        });
      },
      restore: () => {
        createObjectURL.mockRestore();
        revokeObjectURL.mockRestore();
        if (prevDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
        else Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: prevDocument });
        if (prevImage === undefined) Reflect.deleteProperty(globalThis, 'Image');
        else Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: prevImage });
      },
    };
  }

  test.each(['text/plain', 'application/pdf', 'video/mp4', ''])(
    'rejects non-image web selection (%j) cleanly without hanging, leaking blob URLs, or leaving input in DOM',
    async (mimeType) => {
      const env = setupWebDom((input) => {
        input.files = [{ type: mimeType, name: 'bad.file', size: 12 }];
        input.emit('change');
      });
      try {
        await expect(pickChatPhoto()).rejects.toThrow(/could not prepare this photo/i);
        expect(Picker.launchImageLibraryAsync).not.toHaveBeenCalled();
        expect(env.body.children).toHaveLength(0);
        expect(env.createObjectURL).not.toHaveBeenCalled();
        expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
      } finally {
        env.restore();
      }
    },
  );

  test('rejects a corrupt web image file, revokes its blob URL, and cleans up the DOM input', async () => {
    const env = setupWebDom((input) => {
      input.files = [{ type: 'image/jpeg', name: 'corrupt.jpg', size: 20 }];
      input.emit('change');
    });
    env.setImageBehavior('error');
    try {
      await expect(pickChatPhoto()).rejects.toThrow(/could not prepare this photo/i);
      expect(env.body.children).toHaveLength(0);
      expect(env.revokeObjectURL).toHaveBeenCalledWith('blob:web-picked');
      expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
    } finally {
      env.restore();
    }
  });

  test('resolves null and removes input when web file picker is canceled', async () => {
    const env = setupWebDom((input) => {
      input.emit('cancel');
    });
    try {
      await expect(pickChatPhoto()).resolves.toBeNull();
      expect(env.body.children).toHaveLength(0);
      expect(env.createObjectURL).not.toHaveBeenCalled();
    } finally {
      env.restore();
    }
  });

  test('encodes a valid web image, revokes all blob URLs, and cleans up the DOM input', async () => {
    const env = setupWebDom((input) => {
      input.files = [{ type: 'image/jpeg', name: 'ok.jpg', size: 100 }];
      input.emit('change');
    });
    env.setImageBehavior('load');
    context.renderAsync.mockResolvedValue({ ...render, uri: 'blob:web-rendered' });
    render.saveAsync.mockImplementation(async ({ base64 }) => ({
      uri: 'blob:web-jpeg', width: 800, height: 600, base64: base64 ? '/9g=' : undefined,
    }));
    try {
      await expect(pickChatPhoto()).resolves.toBe('/9g=');
      expect(env.body.children).toHaveLength(0);
      expect(env.getLastInput()?.attrs['data-testid']).toBe('file-input');
      expect(env.revokeObjectURL.mock.calls.flat().sort()).toEqual([
        'blob:web-jpeg',
        'blob:web-picked',
        'blob:web-rendered',
      ]);
    } finally {
      env.restore();
    }
  });
});
