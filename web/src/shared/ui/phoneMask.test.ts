import { describe, expect, it } from 'vitest'
import { isFullPhone, maskPhone } from './phoneMask'

const type = (keys: string) => Array.from(keys).reduce((value, key) => maskPhone(value + key, value), '')

describe('Маска телефона', () => {
  it('первая цифра встаёт в скобки, +7 появляется само', () => {
    expect(type('7')).toBe('+7 (7')
    expect(type('7771')).toBe('+7 (777) 1')
    expect(type('7770000000')).toBe('+7 (777) 000-00-00')
    expect(isFullPhone(type('7770000000'))).toBe(true)
  })
  it('лишние цифры и буквы не мешают, восьмёрка - код страны', () => {
    expect(type('77700000009')).toBe('+7 (777) 000-00-00')
    expect(type('a7b7')).toBe('+7 (77')
    expect(type('8')).toBe('+7 (')
    expect(type('87770000000')).toBe('+7 (777) 000-00-00')
  })
  it.each(['+77011112233', '87011112233', '77011112233', '7011112233', '+7 701 111 22 33'])('вставка %s', (raw) => {
    expect(maskPhone(raw)).toBe('+7 (701) 111-22-33')
    expect(maskPhone(`+7 (${raw}`, '+7 (')).toBe('+7 (701) 111-22-33')
  })
  it('стирание до конца очищает поле', () => {
    expect(maskPhone('+7 (', '+7 (7')).toBe('')
    expect(maskPhone('+7 (777) ', '+7 (777) 1')).toBe('+7 (777')
  })
})
