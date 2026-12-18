import type { NavGroup, NavItem } from './nav'
import {
  Banknote, BookOpen, Boxes, Building2, CarFront, ClipboardList, FileText, Hash, Inbox, Landmark, LayoutDashboard, LayoutGrid, Mail,
  MapPin, Network, Package, Radar, Route, ScanText, Settings, ShieldCheck, Star, Tag, Trash2, Truck, UserRound, Users, Wallet, Wrench,
  type LucideIcon,
} from '../shared/ui/icons'

/** Узел сохранённого порядка меню: пункт (с вложенными) или разделитель. */
export type NavNode = { key: string; children?: NavNode[] } | { divider: string }

/** Личная настройка бокового меню (хранится на сервере у сотрудника). */
export interface NavPrefs {
  items?: NavNode[]
  hidden?: string[]
  icons?: Record<string, string>
}

/** Запись меню после применения настроек: пункт или разделитель. */
/** Разделитель с заголовком раздела по умолчанию: id вида grp-<раздел>, подпись nav.groups.<раздел>. */
export const GROUP_PREFIX = 'grp-'
export const groupOf = (divider: string): NavGroup | undefined => (divider.startsWith(GROUP_PREFIX) ? (divider.slice(GROUP_PREFIX.length) as NavGroup) : undefined)

export type NavEntry = NavItem | { divider: string; key: string; group?: NavGroup }

export const isDivider = (entry: NavEntry): entry is { divider: string; key: string } => 'divider' in entry

/** Иконки, из которых можно выбрать для пункта меню («Настроить интерфейс»). */
export const NAV_ICON_CHOICES: Record<string, LucideIcon> = {
  LayoutDashboard, Building2, Truck, Package, Boxes, Route, Wallet, Banknote, Mail, Inbox, Trash2, BookOpen, Settings, Landmark, Users, Network,
  ShieldCheck, Hash, FileText, ClipboardList, Radar, CarFront, MapPin, ScanText, Wrench, UserRound, Tag, Star, LayoutGrid,
}

export function iconFor(item: NavItem, prefs: NavPrefs | undefined): NavItem['icon'] {
  const name = prefs?.icons?.[item.key]
  return (name !== undefined ? NAV_ICON_CHOICES[name] : undefined) ?? item.icon
}

const uid = (() => { let n = 0; return () => `d${Date.now().toString(36)}${String(++n)}` })()
export const newDividerId = uid

/** Пункты по умолчанию в виде сохраняемого порядка (вложенность только на один уровень). */
export function defaultNodes(items: NavItem[]): NavNode[] {
  const out: NavNode[] = []
  let group: NavGroup | undefined
  for (const item of items) {
    // перед первым пунктом нового раздела - заголовок раздела (пустые разделы не появятся: пунктов нет)
    if (item.group && item.group !== group) out.push({ divider: `${GROUP_PREFIX}${item.group}` })
    group = item.group ?? group
    out.push({ key: item.key, ...(item.children && item.key !== 'settings' ? { children: defaultNodes(item.children).filter((n) => !('divider' in n)) } : {}) })
  }
  return out
}

/**
 * Применяет личные настройки к доступным пользователю пунктам: порядок, вложенность,
 * разделители, скрытие и иконки. Пункты, которых нет в настройке (появились позже), встают на
 * прежнее место: под своего родителя, если он на месте, иначе в конец.
 */
export function applyNavPrefs(items: NavItem[], prefs: NavPrefs | undefined): NavEntry[] {
  // без своей настройки - меню по умолчанию, разбитое на разделы с заголовками
  const nodes = prefs?.items && prefs.items.length > 0 ? prefs.items : defaultNodes(items)
  const byKey = new Map<string, NavItem>()
  const parentOf = new Map<string, string>()
  const collect = (list: NavItem[], parent?: string) => {
    for (const item of list) {
      byKey.set(item.key, item)
      if (parent) parentOf.set(item.key, parent)
      if (item.children) collect(item.children, item.key)
    }
  }
  collect(items)
  const used = new Set<string>()
  const build = (list: NavNode[], depth: number): NavEntry[] => {
    const out: NavEntry[] = []
    for (const node of list) {
      if ('divider' in node) {
        if (depth === 0) out.push({ divider: node.divider, key: node.divider, group: groupOf(node.divider) })
        continue
      }
      const item = byKey.get(node.key)
      if (!item || used.has(node.key)) continue
      used.add(node.key)
      if (item.key === 'settings') {
        // подразделы настроек не переставляются: они же в боковой навигации самих настроек
        for (const child of item.children ?? []) used.add(child.key)
        out.push(item)
        continue
      }
      const children = depth === 0 && node.children ? build(node.children, 1).filter((e): e is NavItem => !isDivider(e)) : []
      out.push({ ...item, children: children.length > 0 || item.children ? children : undefined })
    }
    return out
  }
  const result = build(nodes, 0)
  // новые пункты: под прежнего родителя, если он размещён, иначе в конец
  for (const item of byKey.values()) {
    if (used.has(item.key)) continue
    used.add(item.key)
    const parentKey = parentOf.get(item.key)
    const parent = parentKey ? result.find((e): e is NavItem => !isDivider(e) && e.key === parentKey) : undefined
    if (parent) {
      parent.children = [...(parent.children ?? []), item]
    } else {
      const free = (item.children ?? []).filter((c) => !used.has(c.key))
      for (const child of free) used.add(child.key)
      result.push(item.children ? { ...item, children: free } : item)
    }
  }
  return hideAndIcon(result, prefs)
}

function hideAndIcon(entries: NavEntry[], prefs: NavPrefs | undefined): NavEntry[] {
  const hidden = new Set(prefs?.hidden ?? [])
  const walk = (list: NavEntry[]): NavEntry[] =>
    list.flatMap((entry): NavEntry[] => {
      if (isDivider(entry)) return [entry]
      if (hidden.has(entry.key)) return []
      const children = entry.children ? (walk(entry.children) as NavItem[]) : undefined
      return [{ ...entry, icon: iconFor(entry, prefs), children }]
    })
  const result = walk(entries)
  // разделители без пунктов с одной из сторон не рисуем: ни в начале (кроме заголовка раздела), ни в конце, ни подряд
  // заголовок раздела без пунктов тоже не рисуем: из двух подряд остаётся последний (он над пунктами)
  const cleaned: NavEntry[] = []
  for (const entry of result) {
    const last = cleaned[cleaned.length - 1]
    if (isDivider(entry) && last !== undefined && isDivider(last)) cleaned.pop()
    if (isDivider(entry) && cleaned.length === 0 && !entry.group) continue
    cleaned.push(entry)
  }
  while (cleaned.length > 0 && isDivider(cleaned[cleaned.length - 1] as NavEntry)) cleaned.pop()
  return cleaned
}

/** Содержимое редактора: все доступные пункты в текущем порядке настроек (скрытые тоже). */
export function editableNodes(items: NavItem[], prefs: NavPrefs | undefined): NavNode[] {
  const entries = applyNavPrefs(items, { ...prefs, hidden: [] })
  const toNode = (entry: NavEntry): NavNode => {
    if (isDivider(entry)) return { divider: entry.divider }
    return { key: entry.key, ...(entry.children && entry.key !== 'settings' ? { children: entry.children.map(toNode) } : {}) }
  }
  return entries.map(toNode)
}

/** Идентификатор узла: ключ пункта или id разделителя. */
export const nodeId = (node: NavNode): string => ('divider' in node ? node.divider : node.key)

export type DropTarget = { before: string } | { into: string } | { end: true }

const clone = (nodes: NavNode[]): NavNode[] => JSON.parse(JSON.stringify(nodes)) as NavNode[]

/** Можно ли вложить узел в пункт: вкладывается только пункт без своих подпунктов, на один уровень. */
export function canNest(node: NavNode, parent: NavNode | undefined): boolean {
  if ('divider' in node || node.key === 'settings') return false
  if (node.children && node.children.length > 0) return false
  return parent !== undefined && !('divider' in parent) && parent.key !== 'settings' && parent.key !== node.key
}

/**
 * Перенос узла: перед другим узлом (на его уровне), в подпункты пункта или в конец списка.
 * Недопустимый перенос возвращает порядок без изменений. Разделитель живёт только на верхнем уровне.
 */
export function moveNode(nodes: NavNode[], movedId: string, target: DropTarget): NavNode[] {
  const tree = clone(nodes)
  let moved: NavNode | undefined
  const take = (list: NavNode[]): boolean => {
    const i = list.findIndex((n) => nodeId(n) === movedId)
    if (i >= 0) { moved = list.splice(i, 1)[0]; return true }
    return list.some((n) => !('divider' in n) && n.children !== undefined && take(n.children))
  }
  take(tree)
  if (!moved) return nodes
  const node: NavNode = moved
  if ('before' in target && target.before === movedId) return nodes
  if ('into' in target) {
    const parent = tree.find((n) => nodeId(n) === target.into)
    if (!canNest(node, parent) || !parent || 'divider' in parent) return nodes
    parent.children = [...(parent.children ?? []), node]
    return tree
  }
  if ('end' in target) { tree.push(node); return tree }
  const place = (list: NavNode[], top: boolean): boolean => {
    const i = list.findIndex((n) => nodeId(n) === target.before)
    if (i >= 0) {
      if (top) { list.splice(i, 0, node); return true }
      if (!canNest(node, { key: 'x' })) return false
      list.splice(i, 0, node)
      return true
    }
    return list.some((n) => {
      if ('divider' in n || !n.children) return false
      const at = n.children.findIndex((c) => nodeId(c) === target.before)
      if (at < 0) return false
      // перед подпунктом: вкладываем туда же, если узел может быть подпунктом, иначе выносим перед родителем
      if (canNest(node, n)) { n.children.splice(at, 0, node); return true }
      const parentAt = list.indexOf(n)
      list.splice(parentAt, 0, node)
      return true
    })
  }
  if (!place(tree, true)) return nodes
  return tree
}

/** Узлы без пунктов, которых больше нет среди доступных (отключённый модуль, снятое право). */
export function pruneNodes(nodes: NavNode[], known: Set<string>): NavNode[] {
  return nodes.flatMap((n): NavNode[] => {
    if ('divider' in n) return [n]
    if (!known.has(n.key)) return []
    return [{ key: n.key, ...(n.children ? { children: pruneNodes(n.children, known) } : {}) }]
  })
}
