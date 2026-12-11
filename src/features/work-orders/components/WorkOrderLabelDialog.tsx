import { Bluetooth, Printer, Tag } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  labelCode,
  workOrderLabelBitmap,
  workOrderLabelDataUrl,
} from '@/features/work-orders/lib/wo-label'
import { SegmentedControl } from '@/shared/components/SegmentedControl'
import { Button } from '@/shared/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { centerBitmapInWidth } from '@/shared/lib/label-printer/bitmap'
import {
  isBluetoothAvailable,
  PrintCancelledError,
  sendToPrinter,
} from '@/shared/lib/label-printer/ble'
import {
  buildEscPosJob,
  buildTsplJob,
  clampCopies,
  concatJobs,
  ESCPOS_PAPER_WIDTHS,
  type EscPosPaper,
  PRINTER_PROTOCOLS,
  type PrinterProtocol,
} from '@/shared/lib/label-printer/jobs'

const SETTINGS_KEY = 'doubleco.label-printer'

interface LabelSettings {
  protocol: PrinterProtocol
  escposPaper: EscPosPaper
}

function readSettings(): LabelSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as LabelSettings | null
    return {
      protocol: saved?.protocol === 'escpos' ? 'escpos' : 'tspl',
      escposPaper: saved?.escposPaper === '80' ? '80' : '40',
    }
  } catch {
    return { protocol: 'tspl', escposPaper: '40' }
  }
}

function saveSettings(settings: LabelSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Kept for this visit only.
  }
}

interface WorkOrderLabelDialogProps {
  workOrderNumber: string
  sizes: string[]
}

/**
 * Mini WO label (40 × 30 mm) on a Bluetooth label printer, the same way deeraindonesia prints its
 * product labels: the WO code big, the size small below, one label per size.
 */
export function WorkOrderLabelDialog({ workOrderNumber, sizes }: WorkOrderLabelDialogProps) {
  const code = labelCode(workOrderNumber)
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(readSettings)
  const [copies, setCopies] = useState<Record<string, number>>({})
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rows = sizes.map((size) => ({ size, qty: copies[size] ?? 1 }))
  const total = rows.reduce((sum, row) => sum + row.qty, 0)
  const preview = useMemo(
    () => (open && sizes[0] ? workOrderLabelDataUrl({ code, size: sizes[0] }) : null),
    [open, code, sizes],
  )

  const update = (next: Partial<LabelSettings>) => {
    const merged = { ...settings, ...next }
    setSettings(merged)
    saveSettings(merged)
  }

  const print = async () => {
    setError(null)
    setProgress(0)
    try {
      const isEscPos = settings.protocol === 'escpos'
      const jobs = rows
        .filter((row) => row.qty > 0)
        .map((row) => {
          const bitmap = workOrderLabelBitmap({ code, size: row.size }, isEscPos)
          return isEscPos
            ? buildEscPosJob(
                centerBitmapInWidth(bitmap, ESCPOS_PAPER_WIDTHS[settings.escposPaper].dots),
                row.qty,
              )
            : buildTsplJob(bitmap, row.qty)
        })
      if (jobs.length === 0) throw new Error('Jumlah label masih 0.')
      await sendToPrinter(concatJobs(jobs), {
        reconnectEachTime: isEscPos,
        onProgress: (fraction) => setProgress(Math.round(fraction * 100)),
      })
      toast.success(`${total} label dikirim ke printer`)
      setOpen(false)
    } catch (caught) {
      if (caught instanceof PrintCancelledError) return
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setProgress(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Tag />
          Cetak label 40×30
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Label WO {code}</DialogTitle>
          <DialogDescription>
            Printer label Bluetooth, kertas 40×30 mm. Satu label per ukuran.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {preview && (
            <div className="flex justify-center">
              <img
                src={preview}
                alt={`Pratinjau label ${code}`}
                className="w-60 rounded-md border bg-white"
              />
            </div>
          )}
          <SegmentedControl
            label="Jenis printer"
            value={settings.protocol}
            onChange={(protocol) => update({ protocol })}
            className="w-full"
            options={(Object.keys(PRINTER_PROTOCOLS) as PrinterProtocol[]).map((value) => ({
              value,
              label: PRINTER_PROTOCOLS[value],
            }))}
          />
          {settings.protocol === 'escpos' && (
            <div className="space-y-1">
              <SegmentedControl
                label="Lebar kertas"
                value={settings.escposPaper}
                onChange={(escposPaper) => update({ escposPaper })}
                className="w-full"
                options={(Object.keys(ESCPOS_PAPER_WIDTHS) as EscPosPaper[]).map((value) => ({
                  value,
                  label: ESCPOS_PAPER_WIDTHS[value].label,
                }))}
              />
              <p className="text-muted-foreground text-xs">
                Pilih lebar kertas yang terpasang supaya label tercetak di tengah.
              </p>
            </div>
          )}
          {sizes.length === 0 ? (
            <p className="text-muted-foreground text-sm">WO ini belum punya ukuran.</p>
          ) : (
            <ul className="divide-y rounded-2xl border">
              {rows.map((row) => (
                <li key={row.size} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-sm">{code}</span>
                    <span className="block text-muted-foreground text-xs">{row.size}</span>
                  </span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    aria-label={`Jumlah label ${row.size}`}
                    value={row.qty}
                    onChange={(event) =>
                      setCopies((current) => ({
                        ...current,
                        [row.size]: clampCopies(event.target.value),
                      }))
                    }
                    className="h-11 w-20 text-center font-mono"
                  />
                </li>
              ))}
            </ul>
          )}
          {!isBluetoothAvailable() && (
            <p className="text-sm text-warning">
              Browser ini tidak bisa Bluetooth. Pakai Chrome atau Edge di HP Android atau PC.
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)}>
            Tutup
          </Button>
          <Button
            type="button"
            size="lg"
            disabled={total === 0 || progress !== null}
            onClick={() => void print()}
          >
            {progress === null ? <Printer /> : <Bluetooth />}
            {progress === null
              ? `Cetak ${total} label`
              : progress === 0
                ? 'Menyambung…'
                : `Mengirim ${progress}%`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
