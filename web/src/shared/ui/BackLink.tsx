import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { stepsBack } from '../hooks/navHistory'
import { ArrowLeft } from './icons'

/** Стрелка «назад» на странице: возвращает туда, откуда пришли (например, из заказа - в «Операции» финансов), а не всегда в список. */
export function BackLink({ to, label, className = 'size-9 max-md:size-10' }: { to: string; label: string; className?: string }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const goBack = (e: MouseEvent) => {
    const steps = stepsBack(pathname)
    if (steps === null || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    void navigate(-steps)
  }
  return (
    <Link to={to} onClick={goBack} aria-label={`${t('common.back')}: ${label}`} title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-control border border-line bg-surface text-muted hover:text-ink ${className}`}>
      <ArrowLeft className="size-4" aria-hidden="true" />
    </Link>
  )
}
