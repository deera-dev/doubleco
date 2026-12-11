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
import { directPrinterFor, printRaw } from '@/shared/lib/direct-print'
import {
  isBluetoothAvailable,
  PrintCancelledError,
  sendToPrinter,
} from '@/shared/lib/label-printer/ble'
import { buildTsplJob, clampCopies } from '@/shared/lib/label-printer/jobs'

interface WorkOrderLabelDialogProps {
  workOrderNumber: string
  sizes: string[]
}

/**
 * Mini WO label (40 × 30 mm), one per WO: the code big and all its sizes small below. On a PC where
 * a label printer is chosen for direct printing it goes over the USB cable through QZ Tray;
 * anywhere else over Bluetooth, the way deeraindonesia prints its product labels. Both send the
 * same TSPL commands.
 */
export function WorkOrderLabelDialog({ workOrderNumber, sizes }: WorkOrderLabelDialogProps) {
  const code = labelCode(workOrderNumber)
  const [open, setOpen] = useState(false)
  const [copies, setCopies] = useState(1)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const usbPrinter = open ? directPrinterFor('label') : null
  const preview = useMemo(
    () => (open ? workOrderLabelDataUrl({ code, sizes }) : null),
    [open, code, sizes],
  )

  const print = async () => {
    setError(null)
    setProgress(0)
    try {
      if (copies === 0) throw new Error('Jumlah label masih 0.')
      const job = buildTsplJob(workOrderLabelBitmap({ code, sizes }), copies)
      if (usbPrinter) {
        try {
          await printRaw(usbPrinter, job, `label-${code}`)
        } catch (failed) {
          throw new Error(
            `Cetak lewat kabel gagal (QZ Tray belum jalan?): ${failed instanceof Error ? failed.message : String(failed)}`,
          )
        }
        toast.success(`${copies} label dikirim ke ${usbPrinter}`)
      } else {
        await sendToPrinter(job, (fraction) => setProgress(Math.round(fraction * 100)))
        toast.success(`${copies} label dikirim ke printer`)
      }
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
            {usbPrinter
              ? `Lewat kabel USB ke ${usbPrinter}, kertas 40×30 mm.`
              : 'Lewat Bluetooth ke printer label, kertas 40×30 mm.'}{' '}
            Kode WO besar, semua ukuran di bawahnya.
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
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="label-copies" className="font-medium text-sm">
              Jumlah label
            </label>
            <Input
              id="label-copies"
              type="number"
              inputMode="numeric"
              min={0}
              value={copies}
              onChange={(event) => setCopies(clampCopies(event.target.value))}
              className="h-11 w-24 text-center font-mono"
            />
          </div>
          {!usbPrinter && !isBluetoothAvailable() && (
            <p className="text-sm text-warning">
              Browser ini tidak bisa Bluetooth. Pakai Chrome atau Edge di HP Android atau PC.
            </p>
          )}
          {!usbPrinter && (
            <p className="text-muted-foreground text-xs">
              Di PC yang printer labelnya dicolok kabel USB, pilih printer itu di Kalibrasi Cetak →
              Cetak langsung → Label WO, supaya tidak perlu Bluetooth.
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
            disabled={copies === 0 || progress !== null}
            onClick={() => void print()}
          >
            {progress === null ? <Printer /> : <Bluetooth />}
            {progress === null
              ? `Cetak ${copies} label`
              : progress === 0
                ? 'Menyambung…'
                : `Mengirim ${progress}%`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
