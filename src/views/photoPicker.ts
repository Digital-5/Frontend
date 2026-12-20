import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat, type ImageRef, type ImageResult } from 'expo-image-manipulator';
import * as FS from 'expo-file-system/legacy';

const MAX_EDGE = 2048;
const MAX_BYTES = 2 * 1024 * 1024 - 40;
const preparationError = () => new Error('Could not prepare this photo. Try another still image.');
export class PhotoAccessError extends Error {}

function byteLength(base64: string) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if (!base64 || base64.length % 4 !== 0) throw preparationError();
  return base64.length / 4 * 3 - padding;
}

async function readJpeg(output: ImageResult): Promise<string | null> {
  if (![output.width, output.height].every(n => Number.isInteger(n) && n > 0 && n <= MAX_EDGE)) {
    throw preparationError();
  }
  if (output.uri.startsWith('blob:')) {
    if (!output.base64) throw preparationError();
    return byteLength(output.base64) <= MAX_BYTES ? output.base64 : null;
  }
  const info = await FS.getInfoAsync(output.uri);
  if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size <= 0) throw preparationError();
  if (info.size > MAX_BYTES) return null;
  const data = await FS.readAsStringAsync(output.uri, { encoding: FS.EncodingType.Base64 });
  if (byteLength(data) !== info.size) throw preparationError();
  return data;
}

async function removePickerCopy(uri: string) {
  if (uri.startsWith('blob:')) return URL.revokeObjectURL(uri);
  if (!FS.cacheDirectory) return;
  // Never delete gallery originals or content-provider URIs. Expo owns only
  // its cache copy (some iOS versions generate a UUID in the cache root).
  const prefix = `${FS.cacheDirectory}ImagePicker/`;
  if ((uri.startsWith(prefix) && /^[\w-]+\.\w+$/.test(uri.slice(prefix.length))) ||
      (uri.startsWith(FS.cacheDirectory) && /^[a-f0-9-]{36}\.\w+$/i.test(uri.slice(FS.cacheDirectory.length)))) {
    await FS.deleteAsync(uri, { idempotent: true });
  }
}

async function encode(image: ImageRef, source: string) {
  for (const compress of [0.84, 0.6]) {
    const output = await image.saveAsync({ format: SaveFormat.JPEG, compress, base64: source.startsWith('blob:') });
    if (!output.uri || output.uri === source) throw preparationError();
    try {
      const jpeg = await readJpeg(output);
      if (jpeg !== null) return jpeg;
    } finally {
      if (output.uri.startsWith('blob:')) URL.revokeObjectURL(output.uri);
      else await FS.deleteAsync(output.uri, { idempotent: true }); // saveAsync's new cache file
    }
  }
  return null;
}

async function compressPhoto(asset: Picker.ImagePickerAsset) {
  if (asset.type !== 'image' || (asset.mimeType && !asset.mimeType.startsWith('image/')) ||
      ![asset.width, asset.height].every(n => Number.isFinite(n) && n > 0)) throw preparationError();
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    let edge = Math.max(asset.width, asset.height);
    for (const target of [MAX_EDGE, 1280, 800]) {
      if (edge > target) {
        context.resize(asset.width >= asset.height ? { width: target } : { height: target });
        edge = target;
      }
      const image = await context.renderAsync();
      try {
        const jpeg = await encode(image, asset.uri);
        if (jpeg !== null) return jpeg;
      } finally {
        // SDK 54's web renderAsync creates a separate full-quality object URL.
        if ('uri' in image && typeof image.uri === 'string' && image.uri.startsWith('blob:')) URL.revokeObjectURL(image.uri);
        image.release();
      }
      if (edge <= 800) break;
    }
    throw preparationError();
  } finally {
    context.release();
  }
}

export async function pickChatPhoto(): Promise<string | null> {
  // The system picker grants access to this selection, not the whole library.
  const result = await Picker.launchImageLibraryAsync({
    mediaTypes: ['images'], allowsMultipleSelection: false, allowsEditing: false,
    base64: false, exif: false, quality: 1,
  }).catch((error: unknown) => {
    const { code, name, message } = (error ?? {}) as Partial<Record<'code' | 'name' | 'message', string>>;
    if (/permission|denied|notallowed|unauthorized/i.test(`${code} ${name} ${message}`)) {
      throw new PhotoAccessError('Access to the selected photo was denied.');
    }
    throw preparationError();
  });
  if (result.canceled) return null;
  const [asset] = result.assets;
  try {
    if (result.assets.length !== 1) throw preparationError();
    return await compressPhoto(asset);
  } finally {
    await Promise.all(result.assets.flatMap(item => [item.uri, item.pairedVideoAsset?.uri])
      .filter((uri): uri is string => !!uri).map(removePickerCopy));
  }
}
