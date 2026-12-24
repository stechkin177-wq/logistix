import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { EcpBadge } from './EcpBadge'
import { Select } from '../../shared/ui/Select'
import { COMPANY_ACTIVITIES, activityError } from '../company/activity'
import { useCompanyCard, usePatchCompany } from './hooks'

/** Карточка компании на платформе: владелец, тип и решение по заявке с сайта. */
export function CompanyBlock({ id }: { id: number }) {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.companies.manage'))
  const card = useCompanyCard(id)
  const patch = usePatchCompany(id)
  const [target, setTarget] = useState('')
  const c = card.data
  if (card.isError) return <Banner kind="error">{errorMessage(card.error, t)}</Banner>
  if (!c) return null
  const waiting = c.review !== 'approved'
  const options = [...(c.activity === 'solo' ? (['solo'] as const) : []), ...COMPANY_ACTIVITIES].map((a) => ({ value: a, label: t(`activity.${a}.name`) }))
  return (
    <section aria-label={t('platform.review.title')} className={`space-y-3 rounded-card border p-4 text-sm ${c.review === 'pending' ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40' : 'border-line bg-surface'}`}>
      {waiting ? <Badge tone={c.review === 'pending' ? 'warning' : 'danger'}>{t(`platform.review.${c.review}`)}</Badge> : <EcpBadge role={c.ecp} />}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="min-w-0"><dt className="text-xs text-muted">{t('platform.review.owner')}</dt><dd className="break-words font-medium">{c.owner_name || '—'}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-muted">{t('platform.review.phone')}</dt><dd className="break-words">{c.owner_phone.startsWith('+') ? <a className="text-brand-700 underline dark:text-brand-200" href={`tel:${c.owner_phone}`}>{c.owner_phone}</a> : c.owner_phone || '—'}</dd></div>
        <div><dt className="text-xs text-muted">{t('platform.companies.bin')}</dt><dd>{c.bin || '—'}</dd></div>
      </dl>
      <div className="flex flex-wrap items-end gap-3">
        <Select label={t('activity.column')} value={target || c.activity} disabled={!canManage || patch.isPending} options={options} onChange={setTarget} />
        {target && target !== c.activity ? (
          <Button disabled={patch.isPending} onClick={() => { const next = COMPANY_ACTIVITIES.find((a) => a === target); if (next) patch.mutate({ activity: next }, { onSuccess: () => { setTarget('') } }) }}>{t('activity.change')}</Button>
        ) : null}
      </div>
      {target && target !== c.activity ? <p className="text-xs text-muted">{t('activity.changeText')}</p> : null}
      {patch.isError ? <Banner kind="error">{activityError(patch.error, t)}</Banner> : null}
      {waiting && canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={patch.isPending} onClick={() => { patch.mutate({ review: 'approved' }) }}>{t('platform.review.approve')}</Button>
          {c.review === 'pending' ? <Button disabled={patch.isPending} onClick={() => { patch.mutate({ review: 'rejected' }) }}>{t('platform.review.reject')}</Button> : null}
        </div>
      ) : null}
    </section>
  )
}
