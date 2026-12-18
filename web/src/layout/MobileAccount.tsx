import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../shared/api/errors'
import { useAuth } from '../shared/auth/useAuth'
import { useSession } from '../shared/auth/useSession'
import { LogOut, SlidersHorizontal, UserRound } from '../shared/ui/icons'
import { LanguageSwitch } from '../shared/ui/LanguageSwitch'
import { SelectBox } from '../shared/ui/SelectBox'
import { SELECT_CLASS } from '../shared/ui/fieldStyles'
import { ThemeToggle } from '../shared/ui/ThemeToggle'
import { pushToast } from '../shared/ui/toast'
import { InterfaceDialog } from '../features/interface/InterfaceDialog'
import { initials } from './ProfileMenu'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

const ROW = 'flex min-h-11 w-full items-center gap-2.5 border-t border-line px-1 text-sm text-ink'

/** Меню на телефоне, верх: сотрудник и компания, профиль, вид меню, компания, тема, язык, выход. */
export function MobileAccount({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { logout, switchCompany } = useAuth()
  const [busy, setBusy] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  if (!session) return null
  const { company, companies, user } = session
  const person = user.full_name || user.email || user.phone || ''
  return (
    <section aria-label={t('nav.profile')} className="rounded-card border border-line bg-surface px-3 pb-1 pt-3 shadow-card">
      <div className="flex items-center gap-3 pb-3">
        <span aria-hidden="true" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-800 dark:bg-brand-900 dark:text-brand-100">{initials(person)}</span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-ink">{person}</span>
          <span className="block truncate text-sm text-muted">{company.name}</span>
        </span>
      </div>
      <Link to="/profile" onClick={onNavigate} className={ROW}><UserRound className="size-4 text-muted" aria-hidden="true" />{t('nav.profileTitle')}</Link>
      <button type="button" onClick={() => { setCustomizing(true) }} className={ROW}><SlidersHorizontal className="size-4 text-muted" aria-hidden="true" />{t('interface.title')}</button>
      {companies.length >= 2 ? (
        <label className={`${ROW} justify-between`}>
          <span>{t('company.switch')}</span>
          <SelectBox>
            <select aria-label={t('company.switch')} className={`${SELECT_CLASS} max-w-[12rem]`} value={company.id} disabled={busy}
              onChange={(event) => {
                const id = Number(event.target.value)
                if (!Number.isInteger(id) || id === company.id) return
                setBusy(true)
                switchCompany(id).catch((error: unknown) => { pushToast('error', errorMessage(error, t)) }).finally(() => { setBusy(false) })
              }}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </SelectBox>
        </label>
      ) : null}
      {user.platform_role ? <div className="border-t border-line py-2"><WorkspaceSwitcher mode="company" needsCode={user.platform_totp === true} companies={[]} /></div> : null}
      <div className={`${ROW} justify-between`}><span>{t('nav.theme')}</span><ThemeToggle /></div>
      <div className={`${ROW} justify-between`}><span>{t('nav.language')}</span><LanguageSwitch /></div>
      <button type="button" onClick={logout} className={`${ROW} text-red-600 dark:text-red-400`}><LogOut className="size-4" aria-hidden="true" />{t('auth.logout')}</button>
      {customizing ? <InterfaceDialog onClose={() => { setCustomizing(false) }} /> : null}
    </section>
  )
}
