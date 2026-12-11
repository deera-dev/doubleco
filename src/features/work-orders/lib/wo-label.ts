import { grayToBitmap, rgbaToGray } from '@/shared/lib/label-printer/bitmap'
import { LABEL_H, LABEL_W } from '@/shared/lib/label-printer/jobs'

const FONT = (size: number) => `bold ${size}px Arial, Helvetica, Roboto, sans-serif`
const PAD = 8
/** Size text: at most this big, and at least this big before it wraps to a second line. */
const SIZE_MAX = 30
const SIZE_MIN_ONE_LINE = 20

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

/** All sizes of the WO on one or two lines: "MIDI · LONG · JUMBO". */
function layoutSizes(ctx: CanvasRenderingContext2D, sizes: string[], maxWidth: number) {
  const join = (part: string[]) => part.join(' · ').toUpperCase()
  const oneLine = [join(sizes)]
  const oneSize = Math.min(fitFont(ctx, oneLine, maxWidth, SIZE_MAX * 1.05), SIZE_MAX)
  if (oneSize >= SIZE_MIN_ONE_LINE || sizes.length < 2) return { lines: oneLine, size: oneSize }
  const half = Math.ceil(sizes.length / 2)
  const lines = [join(sizes.slice(0, half)), join(sizes.slice(half))]
  return { lines, size: Math.min(fitFont(ctx, lines, maxWidth, SIZE_MAX * 2 * 1.05), SIZE_MAX) }
}

export interface WorkOrderLabel {
  code: string
  sizes: string[]
}

/**
 * Mini WO label, 40 × 30 mm, one per WO: the WO code as big as the paper allows, every size of
 * the WO small below it.
 */
export function drawWorkOrderLabel(
  canvas: HTMLCanvasElement,
  { code, sizes }: WorkOrderLabel,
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

  const sizeLayout = sizes.length > 0 ? layoutSizes(ctx, sizes, LABEL_W - PAD * 2) : null
  const sizeHeight = sizeLayout
    ? Math.ceil(sizeLayout.size * 1.1 * sizeLayout.lines.length) + 14
    : 0
  const codeHeight = LABEL_H - sizeHeight - PAD * 2
  const layout = layoutCode(ctx, code.toUpperCase(), LABEL_W - PAD * 2, codeHeight)
  ctx.font = FONT(layout.size)
  const lineHeight = layout.size * 1.05
  const top = PAD + (codeHeight - lineHeight * layout.lines.length) / 2
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, LABEL_W / 2, top + lineHeight * (index + 0.5))
  })

  if (sizeLayout) {
    // A thin rule, then the sizes.
    ctx.fillRect(PAD * 3, LABEL_H - sizeHeight - 2, LABEL_W - PAD * 6, 3)
    ctx.font = FONT(sizeLayout.size)
    const sizeLine = sizeLayout.size * 1.1
    const sizeTop = LABEL_H - sizeHeight + 8
    sizeLayout.lines.forEach((line, index) => {
      ctx.fillText(line, LABEL_W / 2, sizeTop + sizeLine * (index + 0.5))
    })
  }
  return ctx
}

export function workOrderLabelDataUrl(label: WorkOrderLabel): string {
  const canvas = document.createElement('canvas')
  drawWorkOrderLabel(canvas, label)
  return canvas.toDataURL('image/png')
}

/** TSPL bitmap of one label. */
export function workOrderLabelBitmap(label: WorkOrderLabel) {
  const canvas = document.createElement('canvas')
  const ctx = drawWorkOrderLabel(canvas, label)
  const { data } = ctx.getImageData(0, 0, LABEL_W, LABEL_H)
  return grayToBitmap(rgbaToGray(data, LABEL_W, LABEL_H), LABEL_W, LABEL_H)
}
