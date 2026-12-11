/**
 * Canvas pixels → 1-bit printer bitmap. Ported from deeraindonesia (packages/shared/lib/tsplImage.js),
 * where it prints product labels on the same 40×30 mm BLE printers.
 */

export interface PrinterBitmap {
  widthBytes: number
  height: number
  bytes: Uint8Array
  /** The byte value of eight white dots: TSPL draws black on 0, ESC/POS on 1. */
  whiteByte: number
}

/** RGBA (transparent counts as white) → 0..255 grey. */
export function rgbaToGray(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height)
  for (let index = 0, pixel = 0; index < width * height; index++, pixel += 4) {
    const alpha = (rgba[pixel + 3] ?? 255) / 255
    const red = (rgba[pixel] ?? 255) * alpha + 255 * (1 - alpha)
    const green = (rgba[pixel + 1] ?? 255) * alpha + 255 * (1 - alpha)
    const blue = (rgba[pixel + 2] ?? 255) * alpha + 255 * (1 - alpha)
    gray[index] = Math.round(0.299 * red + 0.587 * green + 0.114 * blue)
  }
  return gray
}

/**
 * Grey → packed rows, 8 dots per byte, most significant bit first. Text and lines print sharp with
 * a plain threshold, so there is no dithering. `invert` is for ESC/POS (bit 1 = black).
 */
export function grayToBitmap(
  gray: Uint8Array,
  width: number,
  height: number,
  { invert = false, threshold = 150 }: { invert?: boolean; threshold?: number } = {},
): PrinterBitmap {
  const widthBytes = Math.ceil(width / 8)
  const bytes = new Uint8Array(widthBytes * height)
  const whiteBit = invert ? 0 : 1
  for (let y = 0; y < height; y++) {
    for (let bx = 0; bx < widthBytes; bx++) {
      let byte = 0
      for (let k = 0; k < 8; k++) {
        const x = bx * 8 + k
        const isBlack = x < width && (gray[y * width + x] ?? 255) < threshold
        byte |= (isBlack ? 1 - whiteBit : whiteBit) << (7 - k)
      }
      bytes[y * widthBytes + bx] = byte
    }
  }
  return { widthBytes, height, bytes, whiteByte: invert ? 0x00 : 0xff }
}

/**
 * Pads a bitmap with white columns on both sides so it lands in the middle of wider paper: ESC/POS
 * always prints from the left edge of the print head.
 */
export function centerBitmapInWidth(bitmap: PrinterBitmap, targetWidthDots: number): PrinterBitmap {
  const targetWidthBytes = Math.ceil(targetWidthDots / 8)
  const { widthBytes, height, bytes, whiteByte } = bitmap
  if (targetWidthBytes <= widthBytes) return bitmap
  const padLeft = Math.floor((targetWidthBytes - widthBytes) / 2)
  const out = new Uint8Array(targetWidthBytes * height).fill(whiteByte)
  for (let row = 0; row < height; row++) {
    out.set(
      bytes.subarray(row * widthBytes, (row + 1) * widthBytes),
      row * targetWidthBytes + padLeft,
    )
  }
  return { widthBytes: targetWidthBytes, height, bytes: out, whiteByte }
}
