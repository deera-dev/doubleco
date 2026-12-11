import type { PrinterBitmap } from '@/shared/lib/label-printer/bitmap'

/** Label stock: 40 × 30 mm with a 2 mm gap, 8 dots per mm (203 dpi). */
export const LABEL = { widthMm: 40, heightMm: 30, gapMm: 2, dotsPerMm: 8 } as const
export const LABEL_W = LABEL.widthMm * LABEL.dotsPerMm
export const LABEL_H = LABEL.heightMm * LABEL.dotsPerMm
export const MAX_COPIES = 999

/**
 * Printer language: TSPL label printers print N copies of one bitmap; ESC/POS receipt/label combos
 * (e.g. CASHCOW CT-321B) do not understand TSPL at all.
 */
export type PrinterProtocol = 'tspl' | 'escpos'
export const PRINTER_PROTOCOLS: Record<PrinterProtocol, string> = {
  tspl: 'TSPL (printer label)',
  escpos: 'ESC/POS (printer struk)',
}

/** ESC/POS paper actually loaded: the label is centred on wider paper. */
export type EscPosPaper = '40' | '80'
export const ESCPOS_PAPER_WIDTHS: Record<EscPosPaper, { label: string; dots: number }> = {
  '40': { label: '40 mm (mode label)', dots: LABEL_W },
  '80': { label: '80 mm (mode struk)', dots: 576 },
}

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff)

export function concatJobs(jobs: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(jobs.reduce((total, job) => total + job.length, 0))
  let offset = 0
  for (const job of jobs) {
    out.set(job, offset)
    offset += job.length
  }
  return out
}

/** One TSPL job: the bitmap once, printed `copies` times. */
export function buildTsplJob(bitmap: PrinterBitmap, copies: number): Uint8Array {
  const head = ascii(
    `SIZE ${LABEL.widthMm} mm,${LABEL.heightMm} mm\r\nGAP ${LABEL.gapMm} mm,0 mm\r\nDIRECTION 0\r\nCLS\r\nBITMAP 0,0,${bitmap.widthBytes},${bitmap.height},0,`,
  )
  return concatJobs([head, bitmap.bytes, ascii(`\r\nPRINT 1,${copies}\r\n`)])
}

/**
 * ESC/POS has no copy count, so the raster goes `copies` times. Each label is sent whole (no
 * trimming of blank rows): on gap paper a made-up feed would drift from the printer's own gap.
 */
export function buildEscPosJob(bitmap: PrinterBitmap, copies: number): Uint8Array {
  const { widthBytes, height, bytes } = bitmap
  const one = concatJobs([
    Uint8Array.from([0x1b, 0x40]),
    Uint8Array.from([
      0x1d,
      0x76,
      0x30,
      0x00,
      widthBytes & 0xff,
      (widthBytes >> 8) & 0xff,
      height & 0xff,
      (height >> 8) & 0xff,
    ]),
    bytes,
    Uint8Array.from([0x0a, 0x0a, 0x0a, 0x0a]),
  ])
  return concatJobs(Array.from({ length: Math.max(0, copies) }, () => one))
}

export function clampCopies(raw: string): number {
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.min(value, MAX_COPIES)
}
