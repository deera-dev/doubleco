import type { PrinterBitmap } from '@/shared/lib/label-printer/bitmap'

/** Label stock: 40 × 30 mm with a 2 mm gap, 8 dots per mm (203 dpi). */
export const LABEL = { widthMm: 40, heightMm: 30, gapMm: 2, dotsPerMm: 8 } as const
export const LABEL_W = LABEL.widthMm * LABEL.dotsPerMm
export const LABEL_H = LABEL.heightMm * LABEL.dotsPerMm
export const MAX_COPIES = 999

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

export function clampCopies(raw: string): number {
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.min(value, MAX_COPIES)
}
