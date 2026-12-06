import type { Codec } from '../../shared/hooks/useUrlState'
import { codecs } from '../../shared/hooks/useUrlState'

/** Первое число текущего месяца в часовом поясе компании: YYYY-MM-01. */
export function currentMonthStart(timeZone?: string, now: Date = new Date()): string {
  let parts: string
  try {
    parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  }
  return `${parts.slice(0, 7)}-01`
}

/**
 * Дата «с» со значением по умолчанию (начало месяца). Явная очистка пишется в адрес как «all»,
 * чтобы отличаться от «параметра нет» (тогда действует значение по умолчанию).
 */
export function defaultedDate(fallback: string): Codec<string> {
  const plain = codecs.date()
  return {
    default: fallback,
    parse: (raw) => (raw[0] === 'all' ? '' : raw[0] === undefined ? fallback : plain.parse(raw)),
    serialize: (v) => (v === fallback ? [] : v === '' ? ['all'] : [v]),
  }
}
