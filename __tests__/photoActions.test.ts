import * as FS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import {
  PhotoExportError,
  PhotoPermissionError,
  savePhotoToLibrary,
  sharePhoto,
} from '../src/service/photoActions';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}));

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  writeAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

jest.mock('expo-media-library', () => ({
  requestPermissionsAsync: jest.fn(),
  saveToLibraryAsync: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(FS.writeAsStringAsync).mockResolvedValue(undefined);
  jest.mocked(FS.deleteAsync).mockResolvedValue(undefined);
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
  jest.mocked(MediaLibrary.requestPermissionsAsync).mockResolvedValue({
    granted: true,
    status: 'granted',
    canAskAgain: true,
    expires: 'never',
  } as MediaLibrary.PermissionResponse);
  jest.mocked(MediaLibrary.saveToLibraryAsync).mockResolvedValue(undefined);
});

describe('photoActions', () => {
  test('sharePhoto writes temp .jpg, strips data URI prefix, shares with JPEG metadata, and deletes temp file', async () => {
    await sharePhoto('  data:image/jpeg;base64,/9j/4AAQ  ');

    expect(FS.writeAsStringAsync).toHaveBeenCalledTimes(1);
    const [writtenUri, writtenBase64, options] = jest.mocked(FS.writeAsStringAsync).mock.calls[0];
    expect(writtenUri).toMatch(/^file:\/\/\/cache\/d5-photo-.*\.jpg$/);
    expect(writtenBase64).toBe('/9j/4AAQ');
    expect(options).toEqual({ encoding: 'base64' });

    expect(Sharing.shareAsync).toHaveBeenCalledWith(writtenUri, {
      mimeType: 'image/jpeg',
      UTI: 'public.jpeg',
      dialogTitle: 'Share photo',
    });
    expect(FS.deleteAsync).toHaveBeenCalledWith(writtenUri, { idempotent: true });
  });

  test('sharePhoto deletes temp file even when Sharing.shareAsync throws', async () => {
    jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('share sheet failed'));

    await expect(sharePhoto('/9j/4AAQ')).rejects.toThrow('share sheet failed');

    const [writtenUri] = jest.mocked(FS.writeAsStringAsync).mock.calls[0];
    expect(FS.deleteAsync).toHaveBeenCalledWith(writtenUri, { idempotent: true });
  });

  test('sharePhoto throws PhotoExportError without writing temp file when sharing is unavailable', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false);

    await expect(sharePhoto('/9j/4AAQ')).rejects.toThrow(PhotoExportError);
    expect(FS.writeAsStringAsync).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  test('savePhotoToLibrary requests write-only permission, saves, and deletes temp file when granted', async () => {
    await savePhotoToLibrary('/9j/4AAQ');

    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledWith(true);
    expect(FS.writeAsStringAsync).toHaveBeenCalledTimes(1);
    const [writtenUri, writtenBase64, options] = jest.mocked(FS.writeAsStringAsync).mock.calls[0];
    expect(writtenUri).toMatch(/^file:\/\/\/cache\/d5-photo-.*\.jpg$/);
    expect(writtenBase64).toBe('/9j/4AAQ');
    expect(options).toEqual({ encoding: 'base64' });

    expect(MediaLibrary.saveToLibraryAsync).toHaveBeenCalledWith(writtenUri);
    expect(FS.deleteAsync).toHaveBeenCalledWith(writtenUri, { idempotent: true });
  });

  test('savePhotoToLibrary deletes temp file even when saveToLibraryAsync throws', async () => {
    jest.mocked(MediaLibrary.saveToLibraryAsync).mockRejectedValueOnce(new Error('save failed'));

    await expect(savePhotoToLibrary('/9j/4AAQ')).rejects.toThrow('save failed');

    const [writtenUri] = jest.mocked(FS.writeAsStringAsync).mock.calls[0];
    expect(FS.deleteAsync).toHaveBeenCalledWith(writtenUri, { idempotent: true });
  });

  test('savePhotoToLibrary throws PhotoPermissionError without writing temp file when permission is denied', async () => {
    jest.mocked(MediaLibrary.requestPermissionsAsync).mockResolvedValueOnce({
      granted: false,
      status: 'denied',
      canAskAgain: false,
      expires: 'never',
    } as MediaLibrary.PermissionResponse);

    await expect(savePhotoToLibrary('/9j/4AAQ')).rejects.toThrow(PhotoPermissionError);
    expect(FS.writeAsStringAsync).not.toHaveBeenCalled();
    expect(MediaLibrary.saveToLibraryAsync).not.toHaveBeenCalled();
  });

  test('empty base64 throws PhotoExportError without writing temp file', async () => {
    await expect(sharePhoto('   ')).rejects.toThrow(PhotoExportError);
    await expect(savePhotoToLibrary('data:image/jpeg;base64,   ')).rejects.toThrow(PhotoExportError);
    expect(FS.writeAsStringAsync).not.toHaveBeenCalled();
    expect(Sharing.isAvailableAsync).not.toHaveBeenCalled();
    expect(MediaLibrary.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});
