import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import type { LucideIcon } from './icons'
import { MobilePinned } from './MobilePinned'

export interface TabDef {
  key: string
  label: string
  disabled?: boolean
  title?: string
  icon?: LucideIcon
  /** Счётчик у подписи (число записей во вкладке). */
  count?: number
}

/** Вкладки (role=tablist); панель рендерит вызывающий. Выбранная вкладка хранится снаружи (URL). */
export function Tabs({
  tabs, active, onChange, label, variant = 'underline', pinned = false,
}: { tabs: TabDef[]; active: string; onChange: (key: string) => void; label: string; variant?: 'underline' | 'pills'; pinned?: boolean }): ReactNode {
  const pills = variant === 'pills'
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  // активная вкладка всегда в видимой части ленты (узкий экран)
  useEffect(() => {
    const el = node?.querySelector('[aria-selected="true"]')
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [active, node])
  // скользящий индикатор: положение и размер активной вкладки внутри ленты (прокрутка ленты его не сбивает)
  const [bar, setBar] = useState<{ left: number; width: number; top: number; height: number } | null>(null)
  const [animate, setAnimate] = useState(false)
  useLayoutEffect(() => {
    if (!node) return
    const measure = () => {
      const el = node.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!el) { setBar(null); return }
      setBar((prev) => {
        const next = { left: el.offsetLeft, width: el.offsetWidth, top: el.offsetTop, height: el.offsetHeight }
        return prev && prev.left === next.left && prev.width === next.width && prev.top === next.top && prev.height === next.height ? prev : next
      })
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(node)
    node.querySelectorAll('[role="tab"]').forEach((b) => { ro?.observe(b) })
    // после загрузки шрифтов ширины вкладок меняются
    const fonts = (document as { fonts?: { ready: Promise<unknown> } }).fonts
    if (fonts) void fonts.ready.then(measure)
    return () => { ro?.disconnect() }
  }, [node, active, tabs.length, pills])
  // первое положение выставляем без анимации, дальше - плавно
  useEffect(() => {
    if (!bar || animate) return
    const id = requestAnimationFrame(() => { setAnimate(true) })
    return () => { cancelAnimationFrame(id) }
  }, [bar, animate])
  const list = (
    <div
      ref={setNode}
      role="tablist"
      aria-label={label}
      className={`thin-scroll scroll-shadow-x relative flex gap-1 overflow-x-auto overscroll-x-contain max-md:touch-none max-md:overflow-x-hidden [--scroll-bg:var(--ui-canvas)] ${pills ? 'rounded-card border border-line bg-surface p-1 shadow-card max-md:p-0.5' : 'shadow-[inset_0_-1px_0_var(--ui-line)]'}`}
    >
      {bar ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute z-0 motion-reduce:transition-none ${animate ? 'transition-[transform,width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]' : ''} ${
            pills ? 'left-0 rounded-control bg-brand-50 dark:bg-white/10' : 'bottom-0 left-0 h-[3px] rounded-full bg-brand-600'
          }`}
          style={
            pills
              ? { width: bar.width, height: bar.height, top: bar.top, transform: `translateX(${String(bar.left)}px)` }
              : { width: bar.width, transform: `translateX(${String(bar.left)}px)` }
          }
        />
      ) : null}
      {tabs.map((tab) => {
        const Icon = tab.icon
        return (
          <button
            key={tab.key}
            role="tab"
            type="button"
            id={`tab-${tab.key}`}
            aria-selected={active === tab.key}
            aria-controls={`panel-${tab.key}`}
            disabled={tab.disabled}
            title={tab.title}
            onClick={() => {
              onChange(tab.key)
            }}
            className={
              pills
                ? `relative z-10 inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-control px-3 py-1.5 text-[13px] transition-colors max-md:min-w-0 max-md:shrink max-md:flex-1 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:px-0.5 max-md:py-1 max-md:text-[11px] disabled:cursor-not-allowed disabled:opacity-50 ${
                    active === tab.key ? 'font-medium text-brand-700 dark:text-brand-100' : 'text-muted hover:bg-surface-2 hover:text-ink'
                  }`
                : `relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm transition-colors max-md:min-w-0 max-md:flex-1 max-md:justify-center max-md:px-1 max-md:text-xs disabled:cursor-not-allowed disabled:opacity-50 ${
                    active === tab.key
                      ? 'font-medium text-brand-700 dark:text-brand-300'
                      : 'text-muted hover:text-ink'
                  }`
            }
          >
            {Icon ? <Icon className={pills ? 'size-3.5 shrink-0' : 'size-4'} aria-hidden="true" /> : null}
            <span className="max-md:max-w-full max-md:truncate">{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 ? (
              <span className="rounded-md border border-line px-1.5 text-[11px] leading-4 text-muted">{tab.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
  // pinned: на телефоне вкладки неподвижны под шапкой страницы
  return pinned ? <MobilePinned>{list}</MobilePinned> : list
}
