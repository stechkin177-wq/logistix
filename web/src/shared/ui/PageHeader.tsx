import { useContext, useEffect, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { stepsBack } from '../hooks/navHistory'
import { useTranslation } from 'react-i18next'
import { useBranding } from '../branding/useBranding'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../hooks/useIsMobile'
import { HeaderSlotContext, HintSlotContext, TitleSlotContext } from './headerBleed'
import { useSession } from '../auth/useSession'
import { currentSection } from '../../layout/TopBar'
import { visibleNav } from '../../layout/nav'
import { useLocation } from 'react-router'
import { PageHint } from './PageHint'
import { useFilterActionsSlot } from './filterActionsSlot'
import { ArrowLeft, type LucideIcon } from './icons'

interface Props {
  title: ReactNode
  icon?: LucideIcon
  subtitle?: ReactNode
  /** Итог списка под названием на компьютере («5 заказов, двум нужен перевозчик»); не меняет вид шапки, как subtitle. */
  summary?: ReactNode
  /** Ссылка «назад»: страница-карточка возвращает в список. */
  back?: { to: string; label: string }
  /** Рядом с названием: статус, метки. */
  meta?: ReactNode
  /** Кнопки справа. */
  actions?: ReactNode
  /** Ключ пояснения (hints.<ключ>.title/text): показывается первой строкой под шапкой. */
  hint?: string
}

/** Единая шапка страницы: [← назад] [иконка] Название [статус] ........ [действия]. Единственный h1 страницы. */
export function PageHeader({ title, icon: Icon, subtitle, summary, back, meta, actions, hint }: Props) {
  const { t } = useTranslation()
  const { app_name: appName } = useBranding()
  const slot = useContext(HeaderSlotContext)
  const hintSlot = useContext(HintSlotContext)
  const titleSlot = useContext(TitleSlotContext)
  const { session } = useSession()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const filterSlot = useFilterActionsSlot()
  // телефон: неподвижная шапка - одна тонкая строка (назад, название, статус); кнопки и подзаголовок уходят в прокручиваемую часть
  const isMobile = useIsMobile()
  const compact = isMobile && Boolean(slot) && Boolean(hintSlot)
  // заголовок вкладки браузера повторяет название раздела: вкладки и история различимы
  const text = typeof title === 'string' ? title : null
  useEffect(() => {
    if (text === null) return
    document.title = `${text} · ${appName}`
    return () => { document.title = appName }
  }, [text, appName])
  // название раздела уже стоит в верхней полосе: повторять его второй строкой не нужно
  const section = slot && session ? currentSection(pathname, visibleNav(session)) : undefined
  const duplicate = Boolean(section && text !== null && text === t(section.labelKey) && !back && !meta)
  // «назад» возвращает туда, откуда пришли (например, из заказа - в «Операции» финансов), а не всегда в список
  const goBack = (e: MouseEvent) => {
    const steps = stepsBack(pathname)
    if (steps === null || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    void navigate(-steps)
  }
  const header = (
    <header className={`${slot ? 'order-1 ' : ''}flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${slot ? 'rounded-card border border-line bg-surface shadow-card ' + (compact ? 'px-2.5 py-1.5' : 'px-3 py-2 md:px-4') : 'pb-2 pt-3'}`}>
      <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-x-3 gap-y-1">
        {back ? (
          <Link
            to={back.to}
            onClick={goBack}
            aria-label={`${t('common.back')}: ${back.label}`}
            title={back.label}
            className={`inline-flex shrink-0 items-center justify-center rounded-control border border-line bg-surface text-muted hover:text-ink ${compact ? 'size-8' : 'size-9'}`}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Link>
        ) : null}
        {Icon ? (
          <span className={`inline-flex shrink-0 items-center justify-center rounded-control bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200 ${compact ? 'size-8' : 'size-9'}`}>
            <Icon className={compact ? 'size-4' : 'size-[18px]'} aria-hidden="true" />
          </span>
        ) : null}
        <div className="min-w-[8rem] max-w-full flex-1">
          <h1 className={`break-words font-semibold leading-tight text-ink ${compact ? 'line-clamp-1 text-base' : 'line-clamp-2 text-lg'}`}>{title}</h1>
          {subtitle && !compact ? <p className="line-clamp-2 text-xs text-muted">{subtitle}</p> : null}
        </div>
        {meta ? <div className="flex flex-wrap items-center gap-2">{meta}</div> : null}
      </div>
      {actions && !compact ? <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div> : null}
    </header>
  )
  const hintNode = hint ? <PageHint hint={hint} /> : null
  if (slot === undefined) return <>{header}{hintNode}</>
  // Компьютер: верхняя полоса - системная (правило владельца). В ней только название раздела; стрелка «назад», статус и
  // кнопки страницы всегда стоят на самой странице: в строке фильтров списка или в строке под полосой.
  if (!isMobile && titleSlot) {
    const same = Boolean(section && text !== null && text === t(section.labelKey) && !back)
    const Name = same ? 'h1' : 'p'
    const plate = section ? (
      <div className="flex min-w-0 flex-1 items-center py-0.5">
        <Name className="line-clamp-1 rounded-full border border-brand-600/50 px-3 py-0.5 text-sm font-medium leading-tight text-brand-700 dark:text-brand-200">{t(section.labelKey)}</Name>
      </div>
    ) : null
    const inFilters = duplicate && actions && filterSlot
    const under = subtitle ?? (same ? null : summary)
    const row = same && !meta && !under && (!actions || inFilters) ? null : (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
        <div className="flex min-w-0 flex-[1_1_20rem] items-center gap-3">
          {back ? (
            <Link to={back.to} onClick={goBack} aria-label={`${t('common.back')}: ${back.label}`} title={back.label}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-muted hover:text-ink">
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Link>
          ) : null}
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {same ? null : <h1 className="line-clamp-1 break-words text-xl font-semibold leading-tight text-ink">{title}</h1>}
              {meta ? <div className="flex flex-wrap items-center gap-2">{meta}</div> : null}
            </div>
            {under ? <p className="line-clamp-1 text-[13px] text-muted">{under}</p> : null}
          </div>
        </div>
        {actions && !inFilters ? <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div> : null}
      </div>
    )
    return (
      <>
        {plate ? createPortal(plate, titleSlot) : null}
        {inFilters ? createPortal(actions, filterSlot) : null}
        {row && slot ? createPortal(row, slot) : null}
        {hintNode && hintSlot ? createPortal(hintNode, hintSlot) : null}
      </>
    )
  }
  if (duplicate) {
    // единственный h1 остаётся для чтения с экрана и вкладки браузера
    const sr = <h1 className="sr-only">{title}</h1>
    // кнопки стоят в строке фильтров справа от поиска; нет строки фильтров - над содержимым
    const inFilters = actions && filterSlot ? createPortal(actions, filterSlot) : null
    const loose = actions && !filterSlot
    const below = (loose || subtitle) && hintSlot ? createPortal(
      <div className="flex flex-wrap items-center justify-between gap-2">
        {subtitle ? <p className="min-w-0 text-xs text-muted">{subtitle}</p> : null}
        {loose ? <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
      </div>, hintSlot) : null
    return <>{sr}{inFilters}{below}{hintNode && hintSlot ? createPortal(hintNode, hintSlot) : null}</>
  }
  const moved = compact && (actions || subtitle) ? (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {subtitle ? <p className="min-w-0 text-xs text-muted">{subtitle}</p> : null}
      {actions ? <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
    </div>
  ) : null
  return (
    <>
      {slot ? createPortal(header, slot) : null}
      {moved && hintSlot ? createPortal(moved, hintSlot) : null}
      {hintNode && hintSlot ? createPortal(hintNode, hintSlot) : null}
    </>
  )
}
