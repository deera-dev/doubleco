import { grayToBitmap, rgbaToGray } from '@/shared/lib/label-printer/bitmap'
import { LABEL_H, LABEL_W } from '@/shared/lib/label-printer/jobs'

const FONT = (size: number) => `bold ${size}px Arial, Helvetica, Roboto, sans-serif`
const PAD = 8
/** Bottom strip for the size line. */
const SIZE_H = 44

/** "WO_W-133 BLS" → "W-133 BLS": the prefix is the same on every label, so it leaves room. */
export function labelCode(workOrderNumber: string): string {
  return workOrderNumber.replace(/^WO[_\s-]*/i, '').trim() || workOrderNumber
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  maxWidth: number,
  maxHeight: number,
) {
  let size = Math.floor(maxHeight / lines.length / 1.05)
  while (size > 10) {
    ctx.font = FONT(size)
    if (lines.every((line) => ctx.measureText(line).width <= maxWidth)) break
    size -= 1
  }
  return size
}

/** One line or two (split at a space), whichever lets the code print bigger. */
function layoutCode(
  ctx: CanvasRenderingContext2D,
  code: string,
  maxWidth: number,
  maxHeight: number,
) {
  const oneLine = { lines: [code], size: fitFont(ctx, [code], maxWidth, maxHeight) }
  const words = code.split(/\s+/)
  let best = oneLine
  for (let cut = 1; cut < words.length; cut++) {
    const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
    const size = fitFont(ctx, lines, maxWidth, maxHeight)
    if (size > best.size) best = { lines, size }
  }
  return best
}

/** Mini WO label, 40 × 30 mm: the WO code as big as the paper allows, the size small below. */
export function drawWorkOrderLabel(
  canvas: HTMLCanvasElement,
  { code, size }: { code: string; size: string },
): CanvasRenderingContext2D {
  canvas.width = LABEL_W
  canvas.height = LABEL_H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas tidak tersedia')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, LABEL_W, LABEL_H)
  ctx.fillStyle = '#000'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const codeHeight = LABEL_H - SIZE_H - PAD * 2
  const layout = layoutCode(ctx, code.toUpperCase(), LABEL_W - PAD * 2, codeHeight)
  ctx.font = FONT(layout.size)
  const lineHeight = layout.size * 1.05
  const top = PAD + (codeHeight - lineHeight * layout.lines.length) / 2
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, LABEL_W / 2, top + lineHeight * (index + 0.5))
  })

  // A thin rule, then the size.
  ctx.fillRect(PAD * 3, LABEL_H - SIZE_H - 2, LABEL_W - PAD * 6, 3)
  const sizeText = size.toUpperCase()
  const sizeFont = fitFont(ctx, [sizeText], LABEL_W - PAD * 2, SIZE_H - 12)
  ctx.font = FONT(Math.min(sizeFont, 30))
  ctx.fillText(sizeText, LABEL_W / 2, LABEL_H - SIZE_H / 2)
  return ctx
}

export function workOrderLabelDataUrl(label: { code: string; size: string }): string {
  const canvas = document.createElement('canvas')
  drawWorkOrderLabel(canvas, label)
  return canvas.toDataURL('image/png')
}

/** Printer bitmap of one label; `invert` for ESC/POS (bit 1 = black). */
export function workOrderLabelBitmap(label: { code: string; size: string }, invert: boolean) {
  const canvas = document.createElement('canvas')
  const ctx = drawWorkOrderLabel(canvas, label)
  const { data } = ctx.getImageData(0, 0, LABEL_W, LABEL_H)
  return grayToBitmap(rgbaToGray(data, LABEL_W, LABEL_H), LABEL_W, LABEL_H, { invert })
}
