import { describe, expect, it } from 'vitest'
import { addDays, computeTotals, daysBetween, grossToNet, netToGross, toCents, vatPercent, computeTotalsByRate, manualRowAmounts, toMilli, toMoneyText } from './invoiceMath'

describe('invoiceMath', () => {
  it('toCents разбирает суммы без потери копеек и отвергает мусор', () => {
    expect(toCents('1000')).toBe(100000n)
    expect(toCents('0.33')).toBe(33n)
    expect(toCents('12.5')).toBe(1250n)
    expect(toCents('')).toBeNull()
    expect(toCents('1,5')).toBeNull()
    expect(toCents('1.234')).toBeNull()
    expect(toCents('-1')).toBeNull()
  })

  it('vatPercent: none = 0, число, иначе null', () => {
    expect(vatPercent('none')).toBe(0)
    expect(vatPercent('16')).toBe(16)
    expect(vatPercent('12.5')).toBe(12.5)
    expect(vatPercent('abc')).toBeNull()
    expect(vatPercent('101')).toBeNull()
  })

  it('НДС считается от суммы, округление вверх с половины, как на сервере', () => {
    expect(computeTotals(['0.33', '0.33', '0.33'], 16)).toEqual({ net: '0.99', vat: '0.16', gross: '1.15' })
    expect(computeTotals(['1000'], 16)).toEqual({ net: '1000.00', vat: '160.00', gross: '1160.00' })
    expect(computeTotals(['0.05'], 10)).toEqual({ net: '0.05', vat: '0.01', gross: '0.06' }) // 0.005 -> 0.01
    expect(computeTotals([], 16)).toEqual({ net: '0.00', vat: '0.00', gross: '0.00' })
    expect(computeTotals(['100'], 0)).toEqual({ net: '100.00', vat: '0.00', gross: '100.00' })
  })

  it('grossToNet и netToGross: цена с НДС переводится в цену без НДС и обратно', () => {
    expect(grossToNet('1120.00', 12)).toBe('1000.00')
    expect(netToGross('1000.00', 12)).toBe('1120.00')
    expect(netToGross('892.8571', 12)).toBe('1000.00') // цена за единицу хранится с 4 знаками
    expect(toMoneyText('892.8571')).toBe('892.86')
    expect(grossToNet('100.00', 0)).toBe('100.00')
    expect(grossToNet('abc', 12)).toBe('abc')
  })

  it('addDays и daysBetween: срок оплаты = дата выставления + дни отсрочки', () => {
    expect(addDays('2026-11-17', 10)).toBe('2026-11-27')
    expect(addDays('2026-12-25', 10)).toBe('2027-01-04')
    expect(addDays('мусор', 3)).toBe('')
    expect(daysBetween('2026-11-17', '2026-11-27')).toBe(10)
    expect(daysBetween('', '2026-11-27')).toBeNull()
  })
})

describe('ручные строки счёта', () => {
  it('количество в тысячных долях; ноль и мусор не принимаются', () => {
    expect(toMilli('1.5')).toBe(1500n)
    expect(toMilli('3')).toBe(3000n)
    expect(toMilli('0')).toBeNull()
    expect(toMilli('1.2345')).toBeNull()
    expect(toMilli('')).toBeNull()
  })

  it('сумма строки = количество * цена; цена «с НДС» переводится в «без НДС» по ставке строки', () => {
    expect(manualRowAmounts('3', '100', 'net', 16)).toEqual({ amountNet: '300.00', unitPrice: '100.0000' })
    expect(manualRowAmounts('1.5', '200.50', 'net', 16)).toEqual({ amountNet: '300.75', unitPrice: '200.5000' })
    expect(manualRowAmounts('1', '1160', 'gross', 16)).toEqual({ amountNet: '1000.00', amountGross: '1160.00', unitPrice: '1000.0000' })
    expect(manualRowAmounts('3', '1000', 'gross', 12)).toEqual({ amountNet: '2678.57', amountGross: '3000.00', unitPrice: '892.8571' })
    expect(manualRowAmounts('x', '1', 'net', 0)).toBeNull()
    expect(manualRowAmounts('1', 'abc', 'net', 0)).toBeNull()
  })

  it('суммы «с НДС» складываются как введены, НДС выделяется из них', () => {
    const row = { net: '86.22', gross: '100.01', percent: 16 }
    expect(computeTotalsByRate([row, row, row])).toEqual({ net: '258.65', vat: '41.38', gross: '300.03' })
  })

  it('НДС считается по группам ставок; при одной ставке совпадает с НДС от общей суммы', () => {
    expect(computeTotalsByRate([{ net: '1000.00', percent: 16 }, { net: '300.00', percent: 16 }, { net: '100.00', percent: 0 }])).toEqual({
      net: '1400.00', vat: '208.00', gross: '1608.00',
    })
    expect(computeTotalsByRate([{ net: '33.33', percent: 12 }, { net: '33.33', percent: 12 }])).toEqual(computeTotals(['33.33', '33.33'], 12))
  })
})
