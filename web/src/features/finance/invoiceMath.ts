import type { Invoice } from './types'
/** Арифметика сумм счёта на клиенте (в копейках, BigInt): зеркало backend/apps/finance/money.py. */

const AMOUNT_RE = /^\d{1,12}(\.\d{1,2})?$/

/** Сумма "1234.5" -> копейки; пусто/мусор/отрицательное -> null. */
export function toCents(value: string): bigint | null {
  const text = value.trim()
  if (!AMOUNT_RE.test(text)) return null
  const [whole = '0', frac = ''] = text.split('.')
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))
}

export function fromCents(cents: bigint): string {
  const sign = cents < 0n ? '-' : ''
  const abs = cents < 0n ? -cents : cents
  return `${sign}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`
}

/** Процент из code значения справочника «Ставки НДС»: none = 0, число 0..100, иначе null. */
export function vatPercent(code: string): number | null {
  if (code === 'none') return 0
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(code)) return null
  const value = Number(code)
  return value >= 0 && value <= 100 ? value : null
}

export interface Totals {
  net: string
  vat: string
  gross: string
}

/** НДС от общей суммы (не по позициям), округление вверх с половины; нечисловые суммы пропускаются. */
export function computeTotals(amounts: string[], percent: number): Totals {
  const net = amounts.reduce((sum, a) => sum + (toCents(a) ?? 0n), 0n)
  const basisPoints = BigInt(Math.round(percent * 100))
  const vat = (net * basisPoints + 5000n) / 10000n
  return { net: fromCents(net), vat: fromCents(vat), gross: fromCents(net + vat) }
}

/** Сумма «с НДС» -> «без НДС» (бэкенд хранит позиции без НДС): gross * 100 / (100 + %), округление от половины. */
export function grossToNet(gross: string, percent: number): string {
  const cents = toCents(gross)
  if (cents === null) return gross
  const bp = BigInt(Math.round(percent * 100))
  const base = 10000n + bp
  return fromCents((cents * 10000n + base / 2n) / base)
}

const PRICE_RE = /^\d{1,12}(\.\d{1,4})?$/

/** Цена с точностью до 4 знаков -> десятитысячные доли; мусор -> null. */
function toTenThousandths(value: string): bigint | null {
  const text = value.trim()
  if (!PRICE_RE.test(text)) return null
  const [whole = '0', frac = ''] = text.split('.')
  return BigInt(whole) * 10000n + BigInt(frac.padEnd(4, '0'))
}

/** Цена «892.8571» -> «892.86»: в поле показываем копейки. */
export function toMoneyText(price: string): string {
  const scaled = toTenThousandths(price)
  return scaled === null ? price : fromCents((scaled + 50n) / 100n)
}

/** Сумма или цена (до 4 знаков) «без НДС» -> «с НДС» для показа в форме при цене «с НДС». */
export function netToGross(net: string, percent: number): string {
  const scaled = toTenThousandths(net)
  if (scaled === null) return net
  const bp = BigInt(Math.round(percent * 100))
  return fromCents((scaled * (10000n + bp) + 500_000n) / 1_000_000n)
}

/** Дата + N дней (ГГГГ-ММ-ДД, без часовых поясов); некорректное -> пусто. */
export function addDays(day: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(days)) return ''
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Разница в днях между датами ГГГГ-ММ-ДД (to - from); некорректное -> null. */
export function daysBetween(from: string, to: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

const QTY_RE = /^\d{1,11}(\.\d{1,3})?$/

/** Количество "1.5" -> тысячные доли (1500); не больше нуля или мусор -> null. */
export function toMilli(value: string): bigint | null {
  const text = value.trim()
  if (!QTY_RE.test(text)) return null
  const [whole = '0', frac = ''] = text.split('.')
  const milli = BigInt(whole) * 1000n + BigInt(frac.padEnd(3, '0'))
  return milli > 0n ? milli : null
}

/**
 * НДС по группам ставок: у позиции своя ставка либо ставка счёта; при единой ставке равно НДС от общей суммы.
 * Позиции с суммой «с НДС» (gross) складываются как введены, НДС выделяется из их суммы.
 */
export function computeTotalsByRate(entries: { net: string; percent: number; gross?: string | null }[]): Totals {
  const groups = new Map<number, bigint>()
  const grossGroups = new Map<number, bigint>()
  for (const { net, gross, percent } of entries) {
    const target = gross == null ? groups : grossGroups
    target.set(percent, (target.get(percent) ?? 0n) + (toCents(gross ?? net) ?? 0n))
  }
  let netTotal = 0n
  let vatTotal = 0n
  for (const [percent, cents] of grossGroups) {
    const bp = BigInt(Math.round(percent * 100))
    const base = 10000n + bp
    const inside = (cents * bp + base / 2n) / base
    netTotal += cents - inside
    vatTotal += inside
  }
  for (const [percent, cents] of groups) {
    netTotal += cents
    vatTotal += (cents * BigInt(Math.round(percent * 100)) + 5000n) / 10000n
  }
  return { net: fromCents(netTotal), vat: fromCents(vatTotal), gross: fromCents(netTotal + vatTotal) }
}

/** Цена за единицу без НДС с точностью до 4 знаков (как хранит сервер): "892.8571". */
function toFixed4(scaled: bigint): string {
  return `${String(scaled / 10000n)}.${String(scaled % 10000n).padStart(4, '0')}`
}

/**
 * Ручная строка: количество * цена. Цена задана «без НДС» либо «с НДС» (тип расчёта счёта) - сумма и цена
 * за единицу для сервера всегда без НДС. null - количество или цена не заполнены правильно.
 */
export function manualRowAmounts(quantity: string, price: string, mode: 'net' | 'gross', percent: number): { amountNet: string; amountGross?: string; unitPrice: string } | null {
  const milli = toMilli(quantity)
  const cents = toCents(price)
  if (milli === null || cents === null) return null
  const product = (milli * cents + 500n) / 1000n // сумма в копейках: тысячные доли количества * копейки цены
  if (mode === 'net') return { amountNet: fromCents(product), unitPrice: toFixed4(cents * 100n) }
  const bp = BigInt(Math.round(percent * 100))
  const base = 10000n + bp
  return { amountNet: grossToNet(fromCents(product), percent), amountGross: fromCents(product), unitPrice: toFixed4((cents * 100n * 10000n + base / 2n) / base) }
}

/** Итоги счёта. У черновика на сервере они ещё не зафиксированы (пишутся при выставлении) - считаем из позиций. */
export function invoiceTotals(invoice: Pick<Invoice, 'status' | 'items' | 'vat_rate' | 'totals' | 'price_mode'>): Totals {
  if (invoice.status !== 'draft') return invoice.totals
  return computeTotalsByRate(invoice.items.map((i) => ({ net: i.amount_net, gross: invoice.price_mode === 'gross' ? i.amount_gross : null, percent: (i.manual && i.vat_rate ? vatPercent(i.vat_rate.code) : null) ?? vatPercent(invoice.vat_rate.code) ?? 0 })))
}
