/**
 * Pure-JS baseline multi-page TIFF encoder (uncompressed 24-bit RGB, little-endian).
 * No DOM or external dependencies.
 */

export interface TiffPage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  dpi?: number;
}

const IFD_ENTRIES = 13;
const IFD_SIZE = 2 + IFD_ENTRIES * 12 + 4; // 162 bytes
const EXTRA_DATA_SIZE = 6 + 8 + 8; // BitsPerSample (6) + XResolution (8) + YResolution (8) = 22 bytes

function writeIfdEntry(
  view: DataView,
  offset: number,
  tag: number,
  type: number,
  count: number,
  valueOrOffset: number,
) {
  view.setUint16(offset, tag, true);
  view.setUint16(offset + 2, type, true);
  view.setUint32(offset + 4, count, true);
  if (type === 3 && count === 1) {
    view.setUint16(offset + 8, valueOrOffset, true);
    view.setUint16(offset + 10, 0, true);
  } else {
    view.setUint32(offset + 8, valueOrOffset, true);
  }
}

/**
 * Encodes one or more RGBA page bitmaps into a single multi-page baseline TIFF file.
 */
export function encodeMultiPageTiff(
  pages: { width: number; height: number; rgba: Uint8ClampedArray }[],
  defaultDpi = 150,
): Uint8Array {
  if (pages.length === 0) {
    throw new Error('At least one page is required to encode a TIFF.');
  }

  let totalBytes = 8; // 8-byte TIFF header
  for (const page of pages) {
    if (page.width <= 0 || page.height <= 0) {
      throw new Error('TIFF page dimensions must be positive.');
    }
    if (page.rgba.length < page.width * page.height * 4) {
      throw new Error('TIFF page RGBA buffer is smaller than width * height * 4.');
    }
    totalBytes += IFD_SIZE + EXTRA_DATA_SIZE + page.width * page.height * 3;
  }

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);

  // TIFF Header: "II" (little-endian), magic 42, first IFD at byte 8
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);

  let cursor = 8;

  for (let index = 0; index < pages.length; index++) {
    const page = pages[index] as TiffPage;
    const dpi = Math.max(1, Math.round(page.dpi ?? defaultDpi));
    const stripBytes = page.width * page.height * 3;
    const ifdOffset = cursor;
    const extraOffset = ifdOffset + IFD_SIZE;
    const bitsOffset = extraOffset;
    const xResOffset = extraOffset + 6;
    const yResOffset = extraOffset + 14;
    const stripOffset = extraOffset + EXTRA_DATA_SIZE;
    const nextIfdOffset = index === pages.length - 1 ? 0 : stripOffset + stripBytes;

    view.setUint16(ifdOffset, IFD_ENTRIES, true);

    let entryOffset = ifdOffset + 2;
    const addEntry = (tag: number, type: number, count: number, value: number) => {
      writeIfdEntry(view, entryOffset, tag, type, count, value);
      entryOffset += 12;
    };

    // Baseline TIFF tags in strictly ascending tag order
    addEntry(256, 4, 1, page.width); // ImageWidth
    addEntry(257, 4, 1, page.height); // ImageLength
    addEntry(258, 3, 3, bitsOffset); // BitsPerSample -> [8, 8, 8]
    addEntry(259, 3, 1, 1); // Compression: None
    addEntry(262, 3, 1, 2); // PhotometricInterpretation: RGB
    addEntry(273, 4, 1, stripOffset); // StripOffsets
    addEntry(277, 3, 1, 3); // SamplesPerPixel: 3
    addEntry(278, 4, 1, page.height); // RowsPerStrip
    addEntry(279, 4, 1, stripBytes); // StripByteCounts
    addEntry(282, 5, 1, xResOffset); // XResolution
    addEntry(283, 5, 1, yResOffset); // YResolution
    addEntry(284, 3, 1, 1); // PlanarConfiguration: Chunky
    addEntry(296, 3, 1, 2); // ResolutionUnit: Inch

    view.setUint32(entryOffset, nextIfdOffset, true);

    // Extra tag payloads
    view.setUint16(bitsOffset, 8, true);
    view.setUint16(bitsOffset + 2, 8, true);
    view.setUint16(bitsOffset + 4, 8, true);

    view.setUint32(xResOffset, dpi, true);
    view.setUint32(xResOffset + 4, 1, true);
    view.setUint32(yResOffset, dpi, true);
    view.setUint32(yResOffset + 4, 1, true);

    // Copy RGBA -> RGB (composited over white if semi-transparent)
    const rgba = page.rgba;
    const pixelCount = page.width * page.height;
    let dst = stripOffset;
    for (let p = 0; p < pixelCount; p++) {
      const src = p * 4;
      const alpha = rgba[src + 3];
      if (alpha === 255) {
        out[dst++] = rgba[src];
        out[dst++] = rgba[src + 1];
        out[dst++] = rgba[src + 2];
      } else {
        const a = alpha / 255;
        const inv = 255 * (1 - a);
        out[dst++] = Math.round(rgba[src] * a + inv);
        out[dst++] = Math.round(rgba[src + 1] * a + inv);
        out[dst++] = Math.round(rgba[src + 2] * a + inv);
      }
    }

    cursor = stripOffset + stripBytes;
  }

  return out;
}
