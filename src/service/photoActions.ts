import { Platform } from 'react-native';

export class PhotoPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoPermissionError';
  }
}

export class PhotoExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoExportError';
  }
}

function normalizeBase64Jpeg(base64Jpeg: string): string {
  const clean = base64Jpeg.trim().replace(/^data:image\/jpeg;base64,/i, '').trim();
  if (!clean) {
    throw new PhotoExportError('Photo data is unavailable.');
  }
  return clean;
}

function triggerWebDownload(cleanBase64: string): void {
  if (typeof document === 'undefined') {
    throw new PhotoExportError('Download is unavailable in this browser.');
  }
  const link = document.createElement('a');
  link.href = `data:image/jpeg;base64,${cleanBase64}`;
  link.download = 'd5-photo.jpg';
  document.body?.appendChild(link);
  link.click();
  link.remove();
}

/**
 * Writes a base64-encoded JPEG to a temporary cache file, runs `task` with its URI,
 * and always deletes the temporary file afterward.
 */
export async function withTempPhotoFile<T>(
  base64Jpeg: string,
  task: (_fileUri: string) => Promise<T>,
): Promise<T> {
  const cleanBase64 = normalizeBase64Jpeg(base64Jpeg);
  const FS = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  if (!FS.cacheDirectory) {
    throw new PhotoExportError('Temporary storage is unavailable.');
  }
  const fileUri = `${FS.cacheDirectory}d5-photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  try {
    try {
      await FS.writeAsStringAsync(fileUri, cleanBase64, {
        encoding: FS.EncodingType.Base64,
      });
    } catch {
      throw new PhotoExportError('Unable to prepare photo file.');
    }
    return await task(fileUri);
  } finally {
    await FS.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
  }
}

/**
 * Shares a base64-encoded JPEG via the native share sheet, or triggers a browser download on web.
 */
export async function sharePhoto(base64Jpeg: string): Promise<void> {
  const cleanBase64 = normalizeBase64Jpeg(base64Jpeg);
  if (Platform.OS === 'web') {
    triggerWebDownload(cleanBase64);
    return;
  }

  const Sharing = require('expo-sharing') as typeof import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) {
    throw new PhotoExportError('Sharing is not available on this device.');
  }

  await withTempPhotoFile(cleanBase64, (uri) =>
    Sharing.shareAsync(uri, {
      mimeType: 'image/jpeg',
      UTI: 'public.jpeg',
      dialogTitle: 'Share photo',
    }),
  );
}

/**
 * Saves a base64-encoded JPEG to the device photo library (write-only permission),
 * or triggers a browser download on web.
 */
export async function savePhotoToLibrary(base64Jpeg: string): Promise<void> {
  const cleanBase64 = normalizeBase64Jpeg(base64Jpeg);
  if (Platform.OS === 'web') {
    triggerWebDownload(cleanBase64);
    return;
  }

  const MediaLibrary = require('expo-media-library') as typeof import('expo-media-library');
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) {
    throw new PhotoPermissionError(
      'Permission to save photos was denied. Enable photo access in device settings to save.',
    );
  }

  await withTempPhotoFile(cleanBase64, (uri) => MediaLibrary.saveToLibraryAsync(uri));
}
