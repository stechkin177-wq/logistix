import { describe, expect, it } from 'vitest'
import { NAV, type NavItem } from './nav'
import { applyNavPrefs, canNest, defaultNodes, editableNodes, isDivider, moveNode, type NavNode } from './navPrefs'

const item = (key: string, children?: NavItem[]): NavItem => ({ key, labelKey: key, path: `/${key}`, children })
const ITEMS = [item('a'), item('b', [item('b1'), item('b2')]), item('c'), { key: 'settings', labelKey: 's', children: [item('s1')] } as NavItem]
const keysOf = (entries: ReturnType<typeof applyNavPrefs>) => entries.map((e) => (isDivider(e) ? '|' : `${e.key}${e.children ? `(${e.children.map((c) => c.key).join(',')})` : ''}`))

describe('applyNavPrefs', () => {
  it('без настроек оставляет меню как есть', () => {
    expect(keysOf(applyNavPrefs(ITEMS, undefined))).toEqual(['a', 'b(b1,b2)', 'c', 'settings(s1)'])
  })

  it('переставляет пункты, вкладывает и вставляет разделитель', () => {
    const nodes: NavNode[] = [{ key: 'c' }, { divider: 'd1' }, { key: 'a', children: [{ key: 'b1' }] }, { key: 'b', children: [{ key: 'b2' }] }, { key: 'settings' }]
    expect(keysOf(applyNavPrefs(ITEMS, { items: nodes }))).toEqual(['c', '|', 'a(b1)', 'b(b2)', 'settings(s1)'])
  })

  it('скрывает пункты и не рисует разделитель по краям', () => {
    const nodes: NavNode[] = [{ divider: 'd0' }, { key: 'a' }, { divider: 'd1' }, { key: 'c' }, { divider: 'd2' }]
    expect(keysOf(applyNavPrefs(ITEMS.slice(0, 3), { items: nodes, hidden: ['b', 'c'] }))).toEqual(['a'])
  })

  it('новые пункты встают под прежнего родителя или в конец', () => {
    const nodes: NavNode[] = [{ key: 'c' }, { key: 'b', children: [{ key: 'b1' }] }]
    expect(keysOf(applyNavPrefs(ITEMS, { items: nodes }))).toEqual(['c', 'b(b1,b2)', 'a', 'settings(s1)'])
  })

  it('иконка пункта берётся из настроек', () => {
    const [first] = applyNavPrefs([item('a')], { icons: { a: 'Truck' } })
    expect(first && !isDivider(first) && first.icon).toBeTruthy()
  })
})

describe('moveNode', () => {
  const base: NavNode[] = [{ key: 'a' }, { key: 'b', children: [{ key: 'b1' }, { key: 'b2' }] }, { key: 'c' }, { key: 'settings' }]
  it('переносит пункт перед другим', () => {
    expect(moveNode(base, 'c', { before: 'a' }).map((n) => ('key' in n ? n.key : n.divider))).toEqual(['c', 'a', 'b', 'settings'])
  })
  it('вкладывает пункт в другой и выносит обратно', () => {
    const nested = moveNode(base, 'a', { into: 'c' })
    expect(nested.find((n) => 'key' in n && n.key === 'c')).toEqual({ key: 'c', children: [{ key: 'a' }] })
    const out = moveNode(nested, 'a', { before: 'b' })
    expect(out.map((n) => ('key' in n ? n.key : n.divider))).toEqual(['a', 'b', 'c', 'settings'])
  })
  it('пункт с подпунктами и настройки не вкладываются', () => {
    expect(moveNode(base, 'b', { into: 'a' })).toBe(base)
    expect(moveNode(base, 'a', { into: 'settings' })).toBe(base)
    expect(canNest({ key: 'settings' }, { key: 'a' })).toBe(false)
  })
  it('разделитель живёт только на верхнем уровне', () => {
    const withDivider: NavNode[] = [...base, { divider: 'd1' }]
    const moved = moveNode(withDivider, 'd1', { before: 'b2' })
    expect(moved.map((n) => ('key' in n ? n.key : n.divider))).toEqual(['a', 'd1', 'b', 'c', 'settings'])
    expect(moveNode(withDivider, 'd1', { into: 'a' })).toBe(withDivider)
  })
})

describe('editableNodes', () => {
  it('содержит все пункты по умолчанию', () => {
    const nodes = editableNodes(NAV, undefined)
    expect(nodes).toEqual(defaultNodes(NAV))
  })
})
