import { Bluetooth, Printer, Tag } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  labelCode,
  workOrderLabelBitmap,
  workOrderLabelDataUrl,
} from '@/features/work-orders/lib/wo-label'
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
import {
  isBluetoothAvailable,
  PrintCancelledError,
  sendToPrinter,
} from '@/shared/lib/label-printer/ble'
import { buildTsplJob, clampCopies, concatJobs } from '@/shared/lib/label-printer/jobs'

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
  const [copies, setCopies] = useState<Record<string, number>>({})
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rows = sizes.map((size) => ({ size, qty: copies[size] ?? 1 }))
  const total = rows.reduce((sum, row) => sum + row.qty, 0)
  // A preview for every size, so a WO with several sizes shows each of its labels.
  const previews = useMemo(
    () =>
      open
        ? Object.fromEntries(sizes.map((size) => [size, workOrderLabelDataUrl({ code, size })]))
        : {},
    [open, code, sizes],
  )

  const print = async () => {
    setError(null)
    setProgress(0)
    try {
      // One job per size: its own bitmap, printed as many times as asked.
      const jobs = rows
        .filter((row) => row.qty > 0)
        .map((row) => buildTsplJob(workOrderLabelBitmap({ code, size: row.size }), row.qty))
      if (jobs.length === 0) throw new Error('Jumlah label masih 0.')
      await sendToPrinter(concatJobs(jobs), (fraction) => setProgress(Math.round(fraction * 100)))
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
            Printer label Bluetooth (TSPL), kertas 40×30 mm. Satu label untuk setiap ukuran WO,
            jumlahnya bisa diatur per ukuran.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {sizes.length === 0 ? (
            <p className="text-muted-foreground text-sm">WO ini belum punya ukuran.</p>
          ) : (
            <ul className="divide-y rounded-2xl border">
              {rows.map((row) => (
                <li key={row.size} className="flex items-center gap-3 px-3 py-2.5">
                  {previews[row.size] && (
                    <img
                      src={previews[row.size]}
                      alt={`Pratinjau label ${code} ${row.size}`}
                      className="w-24 shrink-0 rounded-sm border bg-white"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-sm">{row.size}</span>
                    <span className="block text-muted-foreground text-xs">jumlah label</span>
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
