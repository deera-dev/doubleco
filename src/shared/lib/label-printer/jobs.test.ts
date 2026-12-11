import { describe, expect, it } from 'vitest'
import { centerBitmapInWidth, grayToBitmap } from '@/shared/lib/label-printer/bitmap'
import { buildEscPosJob, buildTsplJob, clampCopies } from '@/shared/lib/label-printer/jobs'

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes)

describe('label printer jobs', () => {
  // 16 × 2 dots: left half black, right half white.
  const gray = Uint8Array.from([
    ...Array(8).fill(0),
    ...Array(8).fill(255),
    ...Array(8).fill(0),
    ...Array(8).fill(255),
  ])

  it('packs TSPL bitmaps with 0 = black', () => {
    const bitmap = grayToBitmap(gray, 16, 2)
    expect([...bitmap.bytes]).toEqual([0x00, 0xff, 0x00, 0xff])
    expect(bitmap.whiteByte).toBe(0xff)
  })

  it('packs ESC/POS bitmaps with 1 = black', () => {
    const bitmap = grayToBitmap(gray, 16, 2, { invert: true })
    expect([...bitmap.bytes]).toEqual([0xff, 0x00, 0xff, 0x00])
  })

  it('builds a TSPL job for 40 × 30 mm with the copy count', () => {
    const job = text(buildTsplJob(grayToBitmap(gray, 16, 2), 3))
    expect(job).toContain('SIZE 40 mm,30 mm')
    expect(job).toContain('GAP 2 mm,0 mm')
    expect(job).toContain('BITMAP 0,0,2,2,0,')
    expect(job.endsWith('PRINT 1,3\r\n')).toBe(true)
  })

  it('repeats the ESC/POS raster once per copy', () => {
    const one = buildEscPosJob(grayToBitmap(gray, 16, 2, { invert: true }), 1)
    expect(buildEscPosJob(grayToBitmap(gray, 16, 2, { invert: true }), 2).length).toBe(
      one.length * 2,
    )
    expect([...one.slice(0, 10)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 2, 0, 2, 0])
  })

  it('centres a label on wider paper', () => {
    const wide = centerBitmapInWidth(grayToBitmap(gray, 16, 2, { invert: true }), 32)
    expect(wide.widthBytes).toBe(4)
    expect([...wide.bytes.slice(0, 4)]).toEqual([0x00, 0xff, 0x00, 0x00])
  })

  it('keeps copies between 0 and 999', () => {
    expect(clampCopies('-2')).toBe(0)
    expect(clampCopies('abc')).toBe(0)
    expect(clampCopies('5000')).toBe(999)
    expect(clampCopies('12')).toBe(12)
  })
})
