// Bound allocations before parsing untrusted data. The upload includes a 24-byte nonce and 16-byte tag.
export const MAX_CIPHERTEXT = 2 * 1024 * 1024;
export const MAX_JPEG = MAX_CIPHERTEXT - 40;
const MAX_EDGE = 2048;

function invalid(): never { throw new Error('Invalid or unsupported photo'); }

/** Check the marker structure of a single 8-bit sequential/progressive JPEG, not its pixels.
 * Only SOF supplies dimensions; APP/EXIF/thumbnail bytes are skipped. Follow markers through
 * every entropy-coded scan to reject second frames, late height updates and trailing images. */
export function checkPhotoJpeg(b: Uint8Array): void {
  const end = b.length;
  if (end > MAX_JPEG || b[0] !== 0xff || b[1] !== 0xd8) invalid();
  const u16 = (at: number) => (b[at] << 8) | b[at + 1];
  let pos = 2, components = 0, scans = 0, segments = 0, inScan = false;
  while (pos < end) {
    if (inScan) {
      // Entropy data may contain stuffed FF00 and standalone restart markers.
      pos = b.indexOf(0xff, pos);
      if (pos < 0) invalid();
    }
    if (b[pos++] !== 0xff) invalid();
    while (pos < end && b[pos] === 0xff) pos++;
    if (pos >= end) invalid();
    const marker = b[pos++];
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    inScan = false;
    if (marker === 0xd9) {
      if (scans === 0 || pos !== end) invalid();
      return;
    }
    if (++segments > 4096 || pos + 2 > end) invalid();
    const len = u16(pos);
    if (len < 2 || len > end - pos) invalid();
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (components !== 0 || len < 8 || b[pos + 2] !== 8) invalid();
      const height = u16(pos + 3), width = u16(pos + 5);
      components = b[pos + 7];
      if (!height || height > MAX_EDGE || !width || width > MAX_EDGE ||
          components < 1 || components > 4 || len !== 8 + 3 * components) invalid();
      for (let i = 0; i < components; i++) {
        const sampling = b[pos + 9 + 3 * i], h = sampling >> 4, v = sampling & 15;
        if (h < 1 || h > 4 || v < 1 || v > 4) invalid();
      }
    } else if (marker === 0xda) {
      const n = b[pos + 2];
      if (len < 6 || n < 1 || n > components || len !== 6 + 2 * n || ++scans > 128) invalid();
      inScan = true;
    } else if (!(marker === 0xc4 || marker === 0xdb || marker === 0xdd || marker === 0xfe ||
                 (marker >= 0xe0 && marker <= 0xef))) {
      invalid(); // Includes DNL, hierarchical frames and reserved JPEG extensions.
    }
    pos += len;
  }
  invalid(); // missing EOI
}
