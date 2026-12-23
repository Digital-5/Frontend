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

async function readWebImageDimensions(uri: string): Promise<{ width: number; height: number }> {
  if (typeof Image === 'undefined') throw preparationError();
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width > 0 && height > 0) resolve({ width, height });
      else reject(preparationError());
    };
    image.onerror = () => reject(preparationError());
    image.src = uri;
  });
}

function launchWebImagePicker(): Promise<Picker.ImagePickerResult> {
  const input = document.createElement('input');
  input.style.display = 'none';
  input.setAttribute('type', 'file');
  input.setAttribute('accept', 'image/*');
  input.setAttribute('data-testid', 'file-input');
  document.body.appendChild(input);

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      if (input.parentNode) input.parentNode.removeChild(input);
    };
    const settleResolve = (value: Picker.ImagePickerResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const settleReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onCancel = () => {
      settleResolve({ canceled: true, assets: null });
    };
    const onChange = () => {
      const files = input.files;
      if (!files || files.length === 0) {
        settleResolve({ canceled: true, assets: null });
        return;
      }
      if (files.length !== 1) {
        settleReject(preparationError());
        return;
      }
      const file = files[0];
      if (!file.type || !file.type.startsWith('image/')) {
        settleReject(preparationError());
        return;
      }
      let uri: string;
      try {
        uri = URL.createObjectURL(file);
      } catch (error) {
        settleReject(error);
        return;
      }
      void readWebImageDimensions(uri).then(
        ({ width, height }) => {
          settleResolve({
            canceled: false,
            assets: [{
              uri,
              width,
              height,
              type: 'image',
              mimeType: file.type,
              fileName: file.name,
              fileSize: file.size,
            }],
          });
        },
        () => {
          URL.revokeObjectURL(uri);
          settleReject(preparationError());
        },
      );
    };

    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    try {
      input.click();
    } catch (error) {
      settleReject(error);
    }
  });
}

export async function pickChatPhoto(): Promise<string | null> {
  // The system picker grants access to this selection, not the whole library.
  // On web, Expo's ExponentImagePicker.web.ts throws inside an uncaught async change
  // listener when a non-image file is picked, leaving its Promise pending forever.
  const pickerPromise =
    typeof document !== 'undefined' && typeof document.createElement === 'function' && document.body
      ? launchWebImagePicker()
      : Picker.launchImageLibraryAsync({
          mediaTypes: ['images'], allowsMultipleSelection: false, allowsEditing: false,
          base64: false, exif: false, quality: 1,
        });
  const result = await pickerPromise.catch((error: unknown) => {
    const { code, name, message } = (error ?? {}) as Partial<Record<'code' | 'name' | 'message', string>>;
    if (/permission|denied|notallowed|unauthorized/i.test(`${code} ${name} ${message}`)) {
      throw new PhotoAccessError('Access to the selected photo was denied.');
    }
    throw preparationError();
  });
  if (result.canceled) return null;
  const assets = result.assets ?? [];
  const [asset] = assets;
  try {
    if (assets.length !== 1) throw preparationError();
    return await compressPhoto(asset);
  } finally {
    await Promise.all(assets.flatMap(item => [item.uri, item.pairedVideoAsset?.uri])
      .filter((uri): uri is string => !!uri).map(removePickerCopy));
  }
}
