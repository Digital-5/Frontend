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
