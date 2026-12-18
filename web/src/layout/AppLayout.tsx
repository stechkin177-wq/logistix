import { useLayoutEffect, useRef, useState } from 'react'
import { BarSlotContext, HeaderSlotContext, HintSlotContext, TitleSlotContext } from '../shared/ui/headerBleed'
import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'
import { MessengerWatcher } from '../features/messenger/MessengerWatcher'
import { useSession } from '../shared/auth/useSession'
import { Toaster } from '../shared/ui/Toaster'
import { LimitDialog } from './LimitBanner'
import { MobileTabBar } from './MobileTabBar'
import { ReadonlyBanner } from './ReadonlyBanner'
import { Sidebar } from './Sidebar'
import { TableWidthsProvider } from './TableWidthsProvider'
import { TopBar } from './TopBar'
import { useTrackHistory } from '../shared/hooks/navHistory'

export function AppLayout() {
  const { t } = useTranslation()
  useTrackHistory()
  const { session } = useSession()
  const [open, setOpen] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // ширина полосы прокрутки основной области: шапка выравнивается по ней без обрезки всплывающих окон
  const mainRef = useRef<HTMLElement>(null)
  const [scrollbar, setScrollbar] = useState(0)
  useLayoutEffect(() => {
    const el = mainRef.current
    if (!el) return
    const measure = () => { setScrollbar(el.offsetWidth - el.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])
  const [hintSlot, setHintSlot] = useState<HTMLElement | null>(null)
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null)

  return (
    <TableWidthsProvider>
    <MessengerWatcher />
    <div className="fixed inset-0 flex overscroll-none bg-canvas text-ink">
      <div className="hidden md:block">
        <Sidebar />
      </div>
      {open ? (
        <div data-state="open" className="ui-overlay fixed inset-0 z-40 flex md:hidden">
          <div className="ui-drawer-left w-72 max-w-[85vw] bg-surface shadow-pop">
            <Sidebar
              flat
              onNavigate={() => {
                setOpen(false)
              }}
            />
          </div>
          <button
            type="button"
            aria-label={t('common.close')}
            className="flex-1 bg-slate-200/60 backdrop-blur-[2px] dark:bg-black/55"
            onClick={() => {
              setOpen(false)
            }}
          />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar actionsRef={setBarSlot} titleRef={setTitleSlot} />
        {/* шапка страницы живёт здесь, вне прокрутки: основной экран начинается строго под ней */}
        <div style={{ paddingRight: scrollbar }} className="shrink-0 touch-none empty:hidden">
          <div ref={setSlot} className="mx-auto flex w-full max-w-[1500px] flex-col px-3 pt-2 empty:hidden md:px-5 md:pt-2" />
        </div>
        <main ref={mainRef} className="thin-scroll min-h-0 min-w-0 flex-1 overscroll-contain overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] p-3 pb-20 pt-0 md:p-5 md:pb-5 md:pt-0">
          <div className="mx-auto w-full max-w-[1500px] space-y-3 pt-3">
            <div ref={setHintSlot} className="space-y-3 empty:hidden" />
            {/* предупреждения - в колонке страницы, ровно по её краям */}
            <div className="space-y-3 pt-3 empty:hidden">
              <ReadonlyBanner />
            </div>
            {/* key: при смене компании страницы монтируются заново и не держат чужие данные */}
            <HeaderSlotContext.Provider value={slot}>
              <HintSlotContext.Provider value={hintSlot}>
                <BarSlotContext.Provider value={barSlot}>
                  <TitleSlotContext.Provider value={titleSlot}>
                    <Outlet key={session?.company.id} />
                  </TitleSlotContext.Provider>
                </BarSlotContext.Provider>
              </HintSlotContext.Provider>
            </HeaderSlotContext.Provider>
          </div>
        </main>
      </div>
      <MobileTabBar onMenu={() => { setOpen(true) }} />
      <LimitDialog />
      <Toaster />
    </div>
    </TableWidthsProvider>
  )
}
