import { describe, expect, it } from 'vitest'
import { labelCode } from '@/features/work-orders/lib/wo-label'

describe('labelCode', () => {
  it('drops the WO_ prefix the paper card shows', () => {
    expect(labelCode('WO_W-133 BLS')).toBe('W-133 BLS')
    expect(labelCode('WO_W-133 BLS_2')).toBe('W-133 BLS_2')
  })

  it('keeps numbers without the prefix', () => {
    expect(labelCode('KHUSUS LEBARAN')).toBe('KHUSUS LEBARAN')
  })
})
