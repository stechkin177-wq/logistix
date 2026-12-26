import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { IconButton } from '../../shared/ui/IconButton'
import { Lock, LockOpen } from '../../shared/ui/icons'
import { TextField } from '../../shared/ui/TextField'
import { useSetBlocked } from './hooks'

/** Ручная блокировка компании с причиной (попадает в историю) и её снятие. Данные не затрагиваются. */
export function BlockSection({ company, blocked }: { company: number; blocked: boolean }) {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const set = useSetBlocked(company)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  if (!session?.permissions.includes('platform.companies.manage')) return null
  const title = t(blocked ? 'platform.companies.unblock' : 'platform.companies.block')
  return (
    <section aria-label={title} className="space-y-3 rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">{t(blocked ? 'platform.companies.blockedNow' : 'platform.companies.blockHint')}</p>
        {open ? null : <IconButton icon={blocked ? LockOpen : Lock} label={title} tone={blocked ? 'neutral' : 'danger'} onClick={() => { setOpen(true) }} />}
      </div>
      {open ? (
        <>
          <TextField label={t('platform.companies.blockReason')} required maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value) }} />
          {set.isError ? <Banner kind="error">{errorMessage(set.error, t)}</Banner> : null}
          <div className="flex gap-2">
            <Button variant="primary" disabled={!reason.trim() || set.isPending} onClick={() => { set.mutate({ blocked: !blocked, reason: reason.trim() }, { onSuccess: () => { setOpen(false); setReason('') } }) }}>{title}</Button>
            <Button disabled={set.isPending} onClick={() => { setOpen(false) }}>{t('common.cancel')}</Button>
          </div>
        </>
      ) : null}
    </section>
  )
}
