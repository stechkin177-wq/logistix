import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useIsMobile } from '../hooks/useIsMobile'
import { FloatingPanel } from './FloatingPanel'
import { Ellipsis, type LucideIcon } from './icons'
import { MobilePinned } from './MobilePinned'

export interface TabDef {
  key: string
  label: string
  /** Короткая подпись для телефона, если полная не помещается («Техника» вместо «Техника на связи»). */
  short?: string
  icon: LucideIcon
  disabled?: boolean
  title?: string
  /** Счётчик у подписи (число записей во вкладке). */
  count?: number
}

/** Кнопка раздела справа в панели: только значок, название - в подсказке. */
export interface TabAction {
  key: string
  label: string
  icon: LucideIcon
  to?: string
  onClick?: () => void
  /** Включена (например, открыт архив). */
  on?: boolean
}

/** Мест на телефоне: со своей кнопкой раздела - на одно меньше. */
const PHONE_SLOTS = 5
/** Место под «Ещё» на компьютере, пока кнопка не нарисована. */
const MORE_WIDTH = 96
/** Линия чуть уже вкладки: не упирается в скругление карточки. */
const LINE_INSET = 10

/** Какие вкладки уходят под «Ещё»: с конца, открытая остаётся на виду. */
function overflowOf(keys: string[], active: string, fits: (visible: string[]) => boolean): string[] {
  let visible = keys
  while (visible.length > 1 && !fits(visible)) {
    const last = visible.findLastIndex((k) => k !== active)
    visible = visible.filter((_, i) => i !== last)
  }
  return keys.filter((k) => !visible.includes(k))
}

/**
 * Единая панель вкладок всех разделов: белая карточка, значок и подпись, под открытой вкладкой едет синяя линия.
 * Не поместились - под «Ещё»; кнопки раздела - значками справа. Панель содержимого рисует вызывающий.
 */
export function Tabs({
  tabs, active, onChange, label, actions = [], pinned = false,
}: { tabs: TabDef[]; active: string; onChange: (key: string) => void; label: string; actions?: TabAction[]; pinned?: boolean }): ReactNode {
  const { t } = useTranslation()
  const phone = useIsMobile()
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const [wide, setWide] = useState<string[]>([])
  const [more, setMore] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const keys = tabs.map((x) => x.key)
  const slots = PHONE_SLOTS - (actions.length > 0 ? 1 : 0)
  const over = phone
    ? overflowOf(keys, active, (v) => v.length + (v.length < keys.length ? 1 : 0) <= slots)
    : wide.filter((k) => keys.includes(k) && k !== active)
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null)
  const [animate, setAnimate] = useState(false)
  const signature = tabs.map((x) => `${x.key}:${x.label}:${String(x.count ?? '')}`).join('|')
  const overKey = over.join('|')

  // компьютер: сколько вкладок помещается по их настоящей ширине
  useLayoutEffect(() => {
    if (!node || phone) return
    const measure = () => {
      const room = node.clientWidth
      if (room === 0) return
      const buttons = [...node.querySelectorAll<HTMLElement>('[role="tab"]')]
      const hidden = buttons.map((b) => b.hidden)
      buttons.forEach((b) => { b.hidden = false })
      const width = new Map(buttons.map((b) => [b.dataset.key ?? '', b.offsetWidth]))
      buttons.forEach((b, i) => { b.hidden = hidden[i] ?? false })
      const all = [...width.keys()]
      const next = overflowOf(all, active, (v) => v.reduce((sum, k) => sum + (width.get(k) ?? 0), v.length < all.length ? MORE_WIDTH : 0) <= room)
      setWide((prev) => (prev.join('|') === next.join('|') ? prev : next))
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(node)
    // после загрузки шрифтов ширины вкладок меняются
    const fonts = (document as { fonts?: { ready: Promise<unknown> } }).fonts
    if (fonts) void fonts.ready.then(measure)
    return () => { ro?.disconnect() }
  }, [node, phone, active, signature])

  // скользящая линия: положение и ширина открытой вкладки
  useLayoutEffect(() => {
    if (!node) return
    const measure = () => {
      const el = node.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!el) { setBar(null); return }
      const next = { left: el.offsetLeft + LINE_INSET, width: Math.max(0, el.offsetWidth - LINE_INSET * 2) }
      setBar((prev) => (prev && prev.left === next.left && prev.width === next.width ? prev : next))
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(node)
    node.querySelectorAll('[role="tab"]').forEach((b) => { ro?.observe(b) })
    return () => { ro?.disconnect() }
  }, [node, active, signature, overKey, phone])
  // первое положение выставляем без анимации, дальше - плавно
  useEffect(() => {
    if (!bar || animate) return
    const id = requestAnimationFrame(() => { setAnimate(true) })
    return () => { cancelAnimationFrame(id) }
  }, [bar, animate])

  const cell = phone
    ? 'relative flex min-w-0 flex-auto flex-col items-center justify-center gap-0.5 px-0.5 pb-2 pt-1.5 text-[11px] leading-4'
    : 'relative inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-sm'
  const iconSize = phone ? 'size-5 shrink-0' : 'size-4 shrink-0'
  const badge = (count: number | undefined, on: boolean, inMenu = false) => (count !== undefined && count > 0 ? (
    <span className={`rounded-full text-center font-semibold tabular-nums ${on ? 'bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200' : 'bg-canvas text-muted'} ${
      phone && !inMenu ? 'absolute left-1/2 top-0.5 ml-1.5 h-4 min-w-4 px-1 text-[10px] leading-4' : 'h-[18px] min-w-[18px] px-1.5 text-[11px] leading-[18px]'
    } ${inMenu ? 'ml-auto' : ''}`}>{count}</span>
  ) : null)
  const tone = (on: boolean) => (on ? 'font-medium text-brand-700 dark:text-brand-300' : 'text-muted hover:text-ink')
  const actionClass = (on?: boolean) => `inline-flex size-9 max-md:size-10 items-center justify-center rounded-control transition-colors ${on ? 'bg-brand-50 text-brand-700 dark:bg-white/10 dark:text-brand-200' : 'text-muted hover:bg-surface-2 hover:text-ink'}`

  const panel = (
    <div className="flex items-stretch rounded-card border border-line bg-surface px-1 shadow-card">
      <div ref={setNode} role="tablist" aria-label={label} className="relative flex min-w-0 flex-1">
        {bar ? (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-0 left-0 h-[3px] rounded-t-full bg-brand-600 motion-reduce:transition-none dark:bg-brand-500 ${animate ? 'transition-[transform,width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]' : ''}`}
            style={{ width: bar.width, transform: `translateX(${String(bar.left)}px)` }}
          />
        ) : null}
        {tabs.map((tab) => {
          const Icon = tab.icon
          const on = active === tab.key
          return (
            <button
              key={tab.key}
              role="tab"
              type="button"
              id={`tab-${tab.key}`}
              data-key={tab.key}
              hidden={over.includes(tab.key)}
              aria-selected={on}
              aria-controls={`panel-${tab.key}`}
              disabled={tab.disabled}
              title={tab.title}
              onClick={() => { onChange(tab.key) }}
              className={`${cell} transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${tone(on)}`}
            >
              <Icon className={iconSize} aria-hidden="true" />
              <span className={phone ? 'max-w-full truncate' : ''}>{phone ? tab.short ?? tab.label : tab.label}</span>
              {tab.count ? ' ' : null}{badge(tab.count, on)}
            </button>
          )
        })}
        {over.length > 0 ? (
          <button ref={moreRef} type="button" aria-haspopup="menu" aria-expanded={more} onClick={() => { setMore(!more) }} className={`${cell} transition-colors ${more ? 'text-ink' : 'text-muted hover:text-ink'}`}>
            <Ellipsis className={iconSize} aria-hidden="true" />
            <span className="whitespace-nowrap">{t('common.moreTabs')}</span>
          </button>
        ) : null}
      </div>
      {actions.length > 0 ? (
        <div className="my-1 ml-1 flex items-center gap-0.5 border-l border-line pl-1">
          {actions.map(({ key, label: name, icon: Icon, to, onClick, on }) => (to
            ? <Link key={key} to={to} aria-label={name} title={name} className={actionClass(on)}><Icon className="size-[18px]" aria-hidden="true" /></Link>
            : <button key={key} type="button" aria-label={name} title={name} aria-pressed={on} onClick={onClick} className={actionClass(on)}><Icon className="size-[18px]" aria-hidden="true" /></button>
          ))}
        </div>
      ) : null}
      <FloatingPanel open={more && over.length > 0} anchor={moreRef} onClose={() => { setMore(false) }} align="end" role="menu" aria-label={label} className="min-w-52 rounded-card border border-line bg-surface p-1.5 text-sm shadow-lg">
        {tabs.filter((x) => over.includes(x.key)).map((tab) => {
          const Icon = tab.icon
          return (
            <button key={tab.key} type="button" role="menuitem" disabled={tab.disabled} title={tab.title} onClick={() => { setMore(false); onChange(tab.key) }}
              className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-ink transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 md:py-2">
              <Icon className="size-[18px] shrink-0 text-muted" aria-hidden="true" />
              <span>{tab.label}</span>
              {badge(tab.count, false, true)}
            </button>
          )
        })}
      </FloatingPanel>
    </div>
  )
  // pinned: на телефоне вкладки неподвижны под шапкой страницы
  return pinned ? <MobilePinned>{panel}</MobilePinned> : panel
}
