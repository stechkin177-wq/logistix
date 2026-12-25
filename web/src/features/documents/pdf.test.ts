import { describe, expect, it } from 'vitest'
import { pageOf } from './pageSize'
import { breakAt } from './pdf'

describe('Разбивка документа на листы PDF', () => {
  it('страница кончается перед строкой, которую иначе разрезало бы', () => {
    expect(breakAt(0, 1000, [{ top: 100, bottom: 200 }, { top: 980, bottom: 1020 }], [])).toBe(980)
    // после сдвига граница проверяется снова
    expect(breakAt(0, 1000, [{ top: 960, bottom: 990 }, { top: 980, bottom: 1020 }], [])).toBe(960)
  })
  it('блок выше листа режется по краю, явный разрыв страницы важнее', () => {
    expect(breakAt(0, 1000, [{ top: 10, bottom: 3000 }], [])).toBe(1000)
    expect(breakAt(0, 1000, [], [400])).toBe(400)
  })
  it('размер листа берётся из страницы документа', () => {
    expect(pageOf('<style>@page { size: A5 landscape; margin: 0 }</style>')).toEqual({ width: 210, height: 148 })
    expect(pageOf('<p>без размера</p>')).toEqual({ width: 210, height: 297 })
  })
})
