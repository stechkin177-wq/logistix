import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { flattenNav, visibleNav, type NavItem } from '../../layout/nav'
import {
  NAV_ICON_CHOICES, canNest, defaultNodes, groupOf, editableNodes, moveNode, newDividerId, nodeId, pruneNodes, type DropTarget, type NavNode, type NavPrefs,
} from '../../layout/navPrefs'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import type { Session } from '../../shared/api/types'
import { SESSION_KEY } from '../../shared/auth/sessionQuery'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Eye, EyeOff, Menu, Plus, Table, RotateCcw, X } from '../../shared/ui/icons'
import { Tabs } from '../../shared/ui/Tabs'
import { RESIZABLE_TABLES, TABLE_COLUMNS } from '../../shared/ui/tableWidths'
import { Toggle } from '../../shared/ui/Toggle'
import { pushToast } from '../../shared/ui/toast'

type Tab = 'menu' | 'tables'

interface Saved { nav: NavPrefs; table_widths: Record<string, Record<string, number>>; table_hidden: Record<string, string[]> }

function useSaveInterface() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Partial<Saved>) => api.patch<Saved>('/profile/interface/', body),
    onSuccess: (data) => {
      qc.setQueryData<Session>(SESSION_KEY, (old) => (old ? { ...old, interface: data } : old))
    },
  })
}

/** Подпись пункта по ключу (для бейджей и полос «сделать подпунктом»). */
function labelOf(byKey: Map<string, NavItem>, t: (k: string) => string, key: string): string {
  const item = byKey.get(key)
  return item ? t(item.labelKey) : key
}

function MenuEditor({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const save = useSaveInterface()
  const items = useMemo(() => (session ? visibleNav(session) : []), [session])
  const byKey = useMemo(() => new Map(flattenNav(items).map((i) => [i.key, i])), [items])
  const prefs = session?.interface?.nav
  const [nodes, setNodes] = useState<NavNode[]>(() => editableNodes(items, prefs))
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(prefs?.hidden ?? []))
  const [icons, setIcons] = useState<Record<string, string>>(() => ({ ...(prefs?.icons ?? {}) }))
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [iconFor, setIconFor] = useState<string | null>(null)

  const drop = (target: DropTarget) => {
    if (dragId) setNodes((cur) => moveNode(cur, dragId, target))
    setDragId(null)
    setOver(null)
  }
  const dragNode = nodes.flatMap((n) => ('divider' in n ? [n] : [n, ...(n.children ?? [])])).find((n) => nodeId(n) === dragId)
  const toggleHidden = (key: string) => {
    setHidden((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const reset = () => { setNodes(defaultNodes(items)); setHidden(new Set()); setIcons({}); setIconFor(null) }
  const submit = () => {
    const known = new Set(byKey.keys())
    const pruned = pruneNodes(nodes, known)
    const isDefault = JSON.stringify(pruned) === JSON.stringify(defaultNodes(items)) && hidden.size === 0 && Object.keys(icons).length === 0
    save.mutate(
      { nav: isDefault ? {} : { items: pruned, hidden: [...hidden].filter((k) => known.has(k)), icons } },
      { onSuccess: () => { pushToast('success', t('interface.saved')); onClose() } },
    )
  }

  const rowCls = (id: string, child: boolean) =>
    `flex items-center gap-2 rounded-control border bg-surface px-2 py-1.5 text-sm ${child ? 'ml-8' : ''} ${over === id && dragId !== id ? 'border-brand-500 ring-1 ring-brand-500' : 'border-line'} ${dragId === id ? 'opacity-50' : ''}`

  const renderItem = (node: Extract<NavNode, { key: string }>, child: boolean) => {
    const item = byKey.get(node.key)
    if (!item) return null
    const Icon = NAV_ICON_CHOICES[icons[node.key] ?? ''] ?? item.icon
    const isHidden = hidden.has(node.key)
    return (
      <li key={node.key}>
        <div
          draggable
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.key); setDragId(node.key) }}
          onDragEnd={() => { setDragId(null); setOver(null) }}
          onDragOver={(e) => { if (dragId) { e.preventDefault(); setOver(node.key) } }}
          onDrop={(e) => { e.preventDefault(); drop({ before: node.key }) }}
          className={rowCls(node.key, child)}
        >
          <span aria-hidden="true" className="cursor-grab select-none text-muted">⋮⋮</span>
          <button
            type="button"
            aria-label={t('interface.iconFor', { name: t(item.labelKey) })}
            aria-expanded={iconFor === node.key}
            onClick={() => { setIconFor(iconFor === node.key ? null : node.key) }}
            className="inline-flex size-7 items-center justify-center rounded-control border border-line hover:bg-surface-2"
          >
            {Icon ? <Icon className="size-4" aria-hidden="true" /> : <span className="size-4" />}
          </button>
          <span className={`min-w-0 flex-1 truncate ${isHidden ? 'text-muted line-through' : 'font-medium'}`}>{t(item.labelKey)}</span>
          <button
            type="button"
            aria-pressed={isHidden}
            aria-label={t(child ? (isHidden ? 'interface.showSub' : 'interface.hideSub') : (isHidden ? 'interface.show' : 'interface.hide'), { name: t(item.labelKey) })}
            title={t(isHidden ? 'interface.show' : 'interface.hide', { name: t(item.labelKey) })}
            onClick={() => { toggleHidden(node.key) }}
            className="inline-flex size-7 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink"
          >
            {isHidden ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        </div>
        {iconFor === node.key ? (
          <div role="group" aria-label={t('interface.pickIcon')} className="mt-1 flex flex-wrap gap-1 rounded-control border border-line bg-surface-2 p-2">
            {Object.entries(NAV_ICON_CHOICES).map(([name, Glyph]) => (
              <button
                key={name}
                type="button"
                aria-label={t('interface.iconName', { name })}
                aria-pressed={(icons[node.key] ?? '') === name}
                onClick={() => { setIcons((cur) => ({ ...cur, [node.key]: name })); setIconFor(null) }}
                className={`inline-flex size-8 items-center justify-center rounded-control border ${(icons[node.key] ?? '') === name ? 'border-brand-500 bg-brand-50 dark:bg-white/10' : 'border-transparent hover:bg-surface'}`}
              >
                <Glyph className="size-4" aria-hidden="true" />
              </button>
            ))}
            <button type="button" onClick={() => { setIcons((cur) => Object.fromEntries(Object.entries(cur).filter(([key]) => key !== node.key))); setIconFor(null) }} className="rounded-control px-2 text-xs text-muted hover:text-ink">{t('interface.defaultIcon')}</button>
          </div>
        ) : null}
        {!child && node.key !== 'settings' ? (
          <>
            {node.children && node.children.length > 0 ? <ul className="mt-1 space-y-1">{node.children.map((c) => ('key' in c ? renderItem(c, true) : null))}</ul> : null}
            {dragNode && canNest(dragNode, node) ? (
              <div
                onDragOver={(e) => { e.preventDefault(); setOver(`into:${node.key}`) }}
                onDrop={(e) => { e.preventDefault(); drop({ into: node.key }) }}
                className={`mt-1 ml-8 rounded-control border border-dashed px-2 py-1 text-xs ${over === `into:${node.key}` ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-white/10' : 'border-line text-muted'}`}
              >
                {t('interface.makeChild', { name: labelOf(byKey, t, node.key) })}
              </div>
            ) : null}
          </>
        ) : null}
      </li>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{t('interface.menuHint')}</p>
      <ul className="max-h-[52vh] space-y-1 overflow-y-auto pr-1" aria-label={t('interface.menuOrder')}>
        {nodes.map((node) =>
          'divider' in node ? (
            <li key={node.divider}>
              <div
                draggable
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.divider); setDragId(node.divider) }}
                onDragEnd={() => { setDragId(null); setOver(null) }}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); setOver(node.divider) } }}
                onDrop={(e) => { e.preventDefault(); drop({ before: node.divider }) }}
                className={`flex items-center gap-2 rounded-control border border-dashed px-2 py-1 text-xs text-muted ${over === node.divider && dragId !== node.divider ? 'border-brand-500' : 'border-line'}`}
              >
                <span aria-hidden="true" className="cursor-grab select-none">⋮⋮</span>
                {groupOf(node.divider) && groupOf(node.divider) !== 'system'
                  ? <span className="flex-1 font-semibold text-ink">{t(`nav.groups.${String(groupOf(node.divider))}`)}</span>
                  : <span className="h-px flex-1 bg-line" aria-hidden="true" />}
                <button type="button" onClick={() => { setNodes((cur) => cur.filter((n) => !('divider' in n && n.divider === node.divider))) }} className="inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 hover:bg-surface-2 hover:text-ink">
                  <X className="size-3" aria-hidden="true" />{t('interface.removeDivider')}
                </button>
              </div>
            </li>
          ) : (
            renderItem(node, false)
          ),
        )}
        <li
          aria-hidden="true"
          onDragOver={(e) => { if (dragId) { e.preventDefault(); setOver('end') } }}
          onDrop={(e) => { e.preventDefault(); drop({ end: true }) }}
          className={`h-6 rounded-control ${over === 'end' ? 'bg-brand-50 ring-1 ring-brand-500 dark:bg-white/10' : ''}`}
        />
      </ul>
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div className="flex gap-2">
          <Button icon={Plus} onClick={() => { setNodes((cur) => [...cur, { divider: newDividerId() }]) }}>{t('interface.addDivider')}</Button>
          <Button icon={RotateCcw} onClick={reset}>{t('interface.reset')}</Button>
        </div>
        <div className="flex gap-2">
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
        </div>
      </div>
    </div>
  )
}

function TablesEditor() {
  const { t } = useTranslation()
  const { session } = useSession()
  const save = useSaveInterface()
  const widths = session?.interface?.table_widths ?? {}
  const hiddenAll = session?.interface?.table_hidden ?? {}
  const setHidden = (id: string, columns: string[]) => {
    const rest = Object.fromEntries(Object.entries(hiddenAll).filter(([key]) => key !== id))
    save.mutate({ table_hidden: columns.length > 0 ? { ...rest, [id]: columns } : rest })
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{t('interface.tablesHint')}</p>
      <ul className="max-h-[56vh] divide-y divide-line overflow-y-auto rounded-control border border-line">
        {RESIZABLE_TABLES.map((id) => {
          const custom = Object.keys(widths[id] ?? {}).length
          const hidden = hiddenAll[id] ?? []
          const name = t(`interface.tables.${id}`)
          return (
            <li key={id} className="space-y-2 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{name}{custom > 0 ? <span className="ml-2 text-xs font-normal text-muted">{t('interface.customColumns', { count: custom })}</span> : null}</span>
                <div className="flex gap-2">
                  <Button
                    aria-label={t('interface.showAllNamed', { name })}
                    disabled={save.isPending || hidden.length === 0}
                    onClick={() => { setHidden(id, []) }}
                  >
                    {t('interface.showAll')}
                  </Button>
                  <Button
                    aria-label={t('interface.resetWidthsNamed', { name })}
                    disabled={save.isPending || custom === 0}
                    onClick={() => {
                      const next = Object.fromEntries(Object.entries(widths).filter(([key]) => key !== id))
                      save.mutate({ table_widths: next }, { onSuccess: () => { pushToast('success', t('interface.widthsReset')) } })
                    }}
                  >
                    {t('interface.resetWidths')}
                  </Button>
                </div>
              </div>
              <ul aria-label={t('interface.columnsOf', { name })} className="grid gap-x-4 sm:grid-cols-2">
                {TABLE_COLUMNS[id].map((col) => (
                  <li key={col.key}>
                    <Toggle
                      label={t(col.labelKey)}
                      aria-label={t('interface.columnToggle', { table: name, column: t(col.labelKey) })}
                      checked={!hidden.includes(col.key)}
                      disabled={col.locked === true || save.isPending}
                      onChange={(event) => { setHidden(id, event.target.checked ? hidden.filter((k) => k !== col.key) : [...hidden, col.key]) }}
                    />
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
    </div>
  )
}

/** «Настроить интерфейс»: порядок бокового меню и ширина колонок списков (хранится на сервере у сотрудника). */
export function InterfaceDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('menu')
  return (
    <Dialog open title={t('interface.title')} onClose={onClose} width="max-w-xl">
      <div className="space-y-3">
        <Tabs
          label={t('interface.title')}
          active={tab}
          onChange={(k) => { setTab(k as Tab) }}
          tabs={[{ key: 'menu', icon: Menu, label: t('interface.tabMenu') }, { key: 'tables', icon: Table, label: t('interface.tabTables') }]}
        />
        {tab === 'menu' ? <MenuEditor onClose={onClose} /> : <TablesEditor />}
      </div>
    </Dialog>
  )
}
