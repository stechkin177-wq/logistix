import { describe, expect, it } from 'vitest'
import { CARDS, missingModules, presetFor, resolveBoard, sizeOf } from './board'

const access = (modules: string[], perms = ['orders.view', 'finance.view', 'fleet.view', 'drivers.view', 'messenger.use']) => ({
  hasModule: (m: string) => modules.includes(m),
  hasPermission: (p: string) => perms.includes(p),
})

describe('дашборд-конструктор: набор карточек', () => {
  it('набор по умолчанию зависит от деятельности компании', () => {
    expect(presetFor(access(['logistics', 'fleet']))).toBe('car')
    expect(presetFor(access(['logistics', 'forwarding']))).toBe('fwd')
    expect(presetFor(access(['logistics', 'forwarding', 'drivers']))).toBe('mix')
    const fwd = resolveBoard(undefined, access(['logistics', 'forwarding', 'finance', 'messenger']))
    expect(fwd.cards).toEqual(['pulse', 'todo', 'money', 'auto', 'cargo', 'docs', 'top', 'chat'])
    const car = resolveBoard(undefined, access(['logistics', 'fleet', 'finance']))
    expect(car.cards).toEqual(['pulse', 'todo', 'plan', 'money', 'veh', 'auto', 'now', 'fuel']) // без мессенджера и приложения водителя - без «Сообщений» и «Осмотров»
  })

  it('свой набор: порядок и размеры; незнакомые и недоступные карточки выпадают', () => {
    const board = resolveBoard({ cards: ['chat', 'gone', 'top', 'money'], sizes: { chat: 'W', top: 'XL', money: 'S' } }, access(['logistics', 'finance', 'messenger']))
    expect(board.cards).toEqual(['chat', 'money'])
    expect(sizeOf(board, 'chat')).toBe('W')
    expect(sizeOf(board, 'money')).toBe('S')
    // пустой сохранённый набор - как по умолчанию
    expect(resolveBoard({ cards: [] }, access(['logistics'])).cards).toEqual(['pulse', 'todo'])
  })

  it('без прав на данные карточка не предлагается, без модуля - подсказка, какой нужен', () => {
    const terms = CARDS.find((c) => c.id === 'insp')
    if (!terms) throw new Error('нет карточки')
    expect(missingModules(terms, access(['logistics']))).toEqual(['fleet', 'driver_app'])
    expect(missingModules(terms, access(['fleet', 'driver_app']))).toEqual([])
    expect(resolveBoard({ cards: ['money', 'cargo'] }, access(['logistics', 'finance'], ['orders.view'])).cards).toEqual(['cargo'])
  })
})
