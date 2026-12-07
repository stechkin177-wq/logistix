import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { ArrowRight, Building2 } from '../../shared/ui/icons'
import { useCompanySetup } from './hooks'

const SEEN_KEY = 'logistix.welcome.seen'

function readSeen(): number[] {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as number[] } catch { return [] }
}

/**
 * Подсказка на главной: пока мастер не завершён, показывает прогресс и ссылку «Продолжить».
 * При первом заходе владельца в компанию сама открывает страницу «Настройка компании» (один раз на браузер).
 */
export function SetupPrompt() {
  const { t } = useTranslation()
  const { session } = useSession()
  const navigate = useNavigate()
  const setup = useCompanySetup()
  const data = setup.data
  const companyId = session?.company.id
  const open = data !== undefined && !data.dismissed && data.done_count < data.total
  useEffect(() => {
    if (!open || companyId === undefined) return
    const seen = readSeen()
    if (seen.includes(companyId)) return
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, companyId])) } catch { /* хранилище недоступно */ }
    void navigate('/welcome')
  }, [open, companyId, navigate])
  if (!data || !open) return null
  return (
    <Link to="/welcome" className="flex items-center gap-3 rounded-card border border-brand-200/70 bg-brand-50/60 px-3 py-2.5 text-sm hover:bg-brand-50 dark:border-line dark:bg-white/5">
      <Building2 className="size-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">{t('welcome.title')}</span>
        <span className="text-muted"> — {t('welcome.ready', { done: data.done_count, total: data.total })}</span>
      </span>
      <span className="inline-flex items-center gap-1 text-brand-700 dark:text-brand-300">{t('welcome.continue')}<ArrowRight className="size-3.5" aria-hidden="true" /></span>
    </Link>
  )
}
