import { RotateCcw, Save } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useMasterData } from '@/features/master-data/api/queries'
import { useSetWorkOrderWageRate } from '@/features/work-orders/api/mutations'
import type { WorkOrder } from '@/features/work-orders/api/schema'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { Label } from '@/shared/components/ui/label'
import { describeError } from '@/shared/lib/error-messages'
import { queryClient } from '@/shared/lib/query-client'

const thousands = new Intl.NumberFormat('id-ID')

/**
 * Wage per pcs for this WO's cards. Normally the S/M/L rate of its category; a WO with changes can
 * get its own. Cards not paid yet follow right away, paid ones keep what was paid.
 */
export function WageRateField({ workOrder }: { workOrder: WorkOrder }) {
  const setRate = useSetWorkOrderWageRate()
  const standard = useMasterData().data?.wageRates.find(
    (group) => group.category === workOrder.category,
  )?.current?.amount
  const shown = workOrder.wageRate ?? standard ?? null
  // Shows the current wage (which may load a moment later) until someone types.
  const [typed, setTyped] = useState<string | null>(null)
  const text = typed ?? (shown === null ? '' : thousands.format(shown))
  const digits = text.replace(/\D/g, '')
  const rate = digits === '' ? null : Number(digits)
  const isValid = rate !== null && rate > 0 && rate <= 10_000_000
  const isChanged = rate !== shown

  const save = (next: number | null) =>
    setRate.mutate(
      { id: workOrder.id, rate: next },
      {
        onSuccess: ({ count }) => {
          // Card wages and this week's payroll change with it.
          void queryClient.invalidateQueries()
          setTyped(null)
          toast.success(
            `${next === null ? 'Upah kembali ke tarif kategori' : 'Upah WO disimpan'}${
              count > 0 ? ` · ${count} kartu ikut berubah` : ''
            }`,
          )
        },
        onError: (error) => toast.error(describeError(error)),
      },
    )

  return (
    <div className="space-y-2 sm:col-span-2">
      <Label htmlFor="wo-wage" className="text-muted-foreground text-xs">
        Upah jahit / pcs
        {workOrder.wageRate === null
          ? workOrder.category
            ? ` (tarif kategori ${workOrder.category})`
            : ''
          : ' (khusus WO ini)'}
      </Label>
      <div className="flex flex-wrap gap-2">
        <div className="relative w-44">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground text-sm">
            Rp
          </span>
          <Input
            id="wo-wage"
            inputMode="numeric"
            value={text}
            onChange={(event) => {
              const next = event.target.value.replace(/\D/g, '')
              setTyped(next === '' ? '' : thousands.format(Number(next)))
            }}
            aria-invalid={text !== '' && !isValid}
            className="h-11 pl-9 font-mono tabular-nums"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={!isChanged || !isValid || setRate.isPending}
          onClick={() => save(rate)}
        >
          <Save />
          {setRate.isPending ? 'Menyimpan…' : 'Simpan'}
        </Button>
        {workOrder.wageRate !== null && (
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            disabled={setRate.isPending}
            onClick={() => save(null)}
          >
            <RotateCcw />
            Pakai tarif kategori
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Ubah kalau WO ini upahnya beda, mis. ada perubahan model. Kartu yang belum dibayar langsung
        ikut harga baru; yang sudah dibayar tidak berubah.
      </p>
    </div>
  )
}
