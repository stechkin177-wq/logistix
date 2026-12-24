import { useLayoutEffect, useRef, type ChangeEvent } from 'react'

const digitsOf = (text: string) => text.replace(/\D/g, '')

/** До десяти цифр после +7 -> «+7 (777) 000-00-00»; пустой номер - пустая строка. */
function format(national: string): string {
  if (!national) return ''
  const [a, b, c, d] = [national.slice(0, 3), national.slice(3, 6), national.slice(6, 8), national.slice(8, 10)]
  return `+7 (${a}${b ? `) ${b}` : ''}${c ? `-${c}` : ''}${d ? `-${d}` : ''}`
}

/** Что показать после правки. Первая введённая цифра встаёт в скобки; ведущая 8 - это тот же код страны;
    вставленный целиком номер (+7…, 8…, 7…) узнаётся сам. */
export function maskPhone(next: string, prev = ''): string {
  let national = digitsOf(next)
  const pasted = national.length - digitsOf(prev).length > 1
  if (next.trimStart().startsWith('+7')) national = national.slice(1)
  if (national.startsWith('8') || (pasted && national.length === 11 && national.startsWith('7'))) national = national.slice(1)
  if (!national) return next.length > prev.length && digitsOf(next) ? '+7 (' : ''
  return format(national.slice(0, 10))
}

export const isFullPhone = (value: string) => digitsOf(value).length === 11

/** Свойства поля телефона: маска, цифровая клавиатура, курсор остаётся на месте при правке в середине. */
export function usePhoneMask(value: string, onValue: (value: string) => void) {
  const caret = useRef<{ el: HTMLInputElement; digits: number } | null>(null)
  useLayoutEffect(() => {
    const at = caret.current
    caret.current = null
    if (!at) return
    let pos = 0
    for (let seen = 0; pos < value.length && seen < at.digits; pos += 1) if (/\d/.test(value.charAt(pos))) seen += 1
    at.el.setSelectionRange(pos, pos)
  })
  return {
    type: 'tel' as const,
    inputMode: 'tel' as const,
    placeholder: '+7 (700) 000-00-00',
    value,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const el = event.target
      let raw = el.value
      let at = el.selectionStart ?? raw.length
      // стёрли скобку, пробел или дефис: стираем цифру перед ними, иначе курсор упрётся в знак
      if (raw.length === value.length - 1 && digitsOf(raw) === digitsOf(value)) {
        while (at > 0 && !/\d/.test(raw.charAt(at - 1))) at -= 1
        if (at > 2) { raw = raw.slice(0, at - 1) + raw.slice(at); at -= 1 }
      }
      const masked = maskPhone(raw, value)
      if (at < raw.length) caret.current = { el, digits: digitsOf(raw.slice(0, at)).length }
      onValue(masked)
    },
  }
}
