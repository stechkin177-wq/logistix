import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { DateInput } from '../../shared/ui/DateInput'
import { pushToast } from '../../shared/ui/toast'
import { WriteButton } from '../../shared/ui/WriteButton'

interface Settings { full_profit_from: string; accounting_start: string | null }

const monthName = (iso: string, shift: number, lang: string) => {
  const [y = 0, m = 1] = iso.split('-').map(Number)
  const name = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1 + shift, 1)))
  const year = new Date(Date.UTC(y, m - 1 + shift, 1)).getUTCFullYear()
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${String(year)}`
}

/** «Полная прибыль»: с какой даты вычитать зарплату водителей и расходы рейсов. */
export function FullProfitSection() {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const { hasPermission } = useSession()
  const query = useQuery({
    queryKey: ['company', 'settings'],
    queryFn: ({ signal }) => api.get<Settings>('/company/settings/', undefined, { signal }),
    enabled: hasPermission('company.view'),
  })
  const [draft, setDraft] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (full_profit_from: string) => api.patch<Settings>('/company/settings/', { full_profit_from }),
    onSuccess: (data) => {
      setDraft(null)
      qc.setQueryData(['company', 'settings'], data)
      for (const key of ['dashboard', 'finance', 'orders', 'trips']) void qc.invalidateQueries({ queryKey: [key] })
      pushToast('success', t('company.saved'))
    },
  })
  const saved = query.data?.full_profit_from
  if (!saved) return null
  const value = draft ?? saved
  const accounting = query.data?.accounting_start ?? ''
  const start = accounting > (value || saved) ? accounting : value || saved
  const wholeMonth = start.endsWith('-01')
  const rows = [
    { name: monthName(start, wholeMonth ? -1 : 0, i18n.language), hint: t('finance.profit.boundaryOldHint'), kind: t('finance.profit.boundaryOld') },
    { name: monthName(start, wholeMonth ? 0 : 1, i18n.language), hint: t('finance.profit.boundaryFullHint'), kind: t('finance.profit.boundaryFull') },
  ]
  return (
    <Card aria-labelledby="fs-profit">
      <CardHeader title={<span id="fs-profit">{t('finance.profit.settingsTitle')}</span>} />
      <CardBody className="space-y-3 text-sm">
        <p className="text-muted">{t('finance.profit.settingsHint')}</p>
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label={t('finance.profit.settingsFrom')} hint={t('finance.profit.settingsFromHint')} value={value} onChange={setDraft} />
          {draft !== null && draft !== saved ? <WriteButton variant="primary" permission="company.update" disabled={draft === '' || save.isPending} onClick={() => { save.mutate(draft) }}>{t('common.save')}</WriteButton> : null}
        </div>
        <div className="border-t border-line pt-3">
          <p className="font-medium">{t('finance.profit.boundary')}</p>
          <dl className="mt-1 space-y-1.5">
            {rows.map((r) => (
              <div key={r.name} className="flex items-start justify-between gap-3">
                <dt>{r.name}<span className="block text-xs text-muted">{r.hint}</span></dt>
                <dd className="shrink-0">{r.kind}</dd>
              </div>
            ))}
          </dl>
        </div>
      </CardBody>
    </Card>
  )
}
