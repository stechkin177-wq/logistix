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
    expect(fwd.cards).toEqual(['pulse', 'todo', 'loads', 'money', 'work', 'cargo', 'docs', 'status', 'top', 'chat'])
    const car = resolveBoard(undefined, access(['logistics', 'fleet', 'finance']))
    expect(car.cards).toEqual(['pulse', 'todo', 'plan', 'terms', 'loads', 'money', 'work', 'now', 'veh', 'fuel', 'status']) // без мессенджера и приложения водителя - без «Сообщений» и «Осмотров»
  })

  it('свой набор: порядок и размеры; незнакомые и недоступные карточки выпадают', () => {
    const board = resolveBoard({ cards: ['status', 'gone', 'top', 'money'], sizes: { status: 'W', top: 'XL', money: 'S' } }, access(['logistics', 'finance']))
    expect(board.cards).toEqual(['status', 'money'])
    expect(sizeOf(board, 'status')).toBe('W')
    expect(sizeOf(board, 'money')).toBe('S')
    // пустой сохранённый набор - как по умолчанию
    expect(resolveBoard({ cards: [] }, access(['logistics'])).cards).toEqual(['pulse', 'todo', 'loads', 'work', 'status'])
  })

  it('без прав на данные карточка не предлагается, без модуля - подсказка, какой нужен', () => {
    const terms = CARDS.find((c) => c.id === 'terms')
    if (!terms) throw new Error('нет карточки')
    expect(missingModules(terms, access(['logistics']))).toEqual(['fleet', 'drivers'])
    expect(missingModules(terms, access(['drivers']))).toEqual([])
    expect(resolveBoard({ cards: ['money', 'work'] }, access(['logistics', 'finance'], ['orders.view'])).cards).toEqual(['work'])
  })
})
