/** Знаки валют рейса: водителю и офису они привычнее кодов. */
export const SIGNS: Record<string, string> = { KZT: '₸', RUB: '₽', CNY: '¥', BYN: 'Br', USD: '$', EUR: '€' }
export const sign = (code: string): string => SIGNS[code] ?? code
const NBSP = '\u00a0'

/** Ввод человека («1 200,5») в число; пусто или не число - null. */
export function toNumber(value: string | number | null | undefined): number | null {
  const text = String(value ?? '').replace(/[\s\u00a0]/g, '').replace(',', '.')
  if (text === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

/** «12 500,5»: копейки показываются, только если они есть. */
export const digits = (value: string | number | null | undefined): string => {
  const n = toNumber(value) ?? 0
  const [whole = '0', cents = ''] = Math.abs(n).toFixed(2).split('.')
  const tail = cents.replace(/0+$/, '')
  return `${n < 0 && Math.abs(n) >= 0.005 ? '−' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, NBSP)}${tail ? `,${tail}` : ''}`
}

/** «12 500 ₸», «6 299,50 ₽»: копейки всегда двумя знаками. */
export const sum = (value: string | number | null | undefined, code: string): string => `${digits(value).replace(/,(\d)$/, ',$10')}${NBSP}${sign(code)}`
