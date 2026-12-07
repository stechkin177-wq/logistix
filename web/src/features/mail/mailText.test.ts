import { describe, expect, it } from 'vitest'
import { formatSize, signatureHtml, splitAddresses, swapSignature, textToHtml } from './mailText'

describe('mailText', () => {
  it('textToHtml: абзацы, переносы и экранирование', () => {
    expect(textToHtml('Привет\nмир\n\n<b>x</b>')).toBe('<p>Привет<br>мир</p><p>&lt;b&gt;x&lt;/b&gt;</p>')
    expect(textToHtml('')).toBe('')
  })
  it('swapSignature: подпись добавляется, заменяется и не дублируется', () => {
    const body = '<p>Текст</p>'
    const first = swapSignature(body, '', 'Иван')
    expect(first).toBe(body + signatureHtml('Иван'))
    expect(swapSignature(first, '', 'Иван')).toBe(first)
    expect(swapSignature(first, 'Иван', 'Пётр')).toBe(body + signatureHtml('Пётр'))
    expect(swapSignature(first, 'Иван', '')).toBe(body)
    expect(swapSignature(body, 'Другая', 'Пётр')).toBe(body)
  })
  it('splitAddresses и formatSize', () => {
    expect(splitAddresses('a@b.kz, c@d.kz;  e@f.kz')).toEqual(['a@b.kz', 'c@d.kz', 'e@f.kz'])
    expect(formatSize(500)).toBe('500 Б')
    expect(formatSize(2048)).toBe('2 КБ')
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 МБ')
  })
})
