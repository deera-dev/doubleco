import { describe, expect, it } from 'vitest'
import { grayToBitmap } from '@/shared/lib/label-printer/bitmap'
import { buildTsplJob, clampCopies, concatJobs } from '@/shared/lib/label-printer/jobs'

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
    expect([...grayToBitmap(gray, 16, 2).bytes]).toEqual([0x00, 0xff, 0x00, 0xff])
  })

  it('builds a TSPL job for 40 × 30 mm with the copy count', () => {
    const job = text(buildTsplJob(grayToBitmap(gray, 16, 2), 3))
    expect(job).toContain('SIZE 40 mm,30 mm')
    expect(job).toContain('GAP 2 mm,0 mm')
    expect(job).toContain('BITMAP 0,0,2,2,0,')
    expect(job.endsWith('PRINT 1,3\r\n')).toBe(true)
  })

  it('sends one job per size, one after the other', () => {
    const midi = buildTsplJob(grayToBitmap(gray, 16, 2), 2)
    const long = buildTsplJob(grayToBitmap(gray, 16, 2), 1)
    const all = text(concatJobs([midi, long]))
    expect(all.match(/PRINT 1,/g)).toHaveLength(2)
    expect(all).toContain('PRINT 1,2')
    expect(all.endsWith('PRINT 1,1\r\n')).toBe(true)
  })

  it('keeps copies between 0 and 999', () => {
    expect(clampCopies('-2')).toBe(0)
    expect(clampCopies('abc')).toBe(0)
    expect(clampCopies('5000')).toBe(999)
    expect(clampCopies('12')).toBe(12)
  })
})
