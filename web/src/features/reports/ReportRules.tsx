import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Card } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { TripMoneyRules } from './TripMoneyRules'
import { useReportSettings, useSaveRatingSettings } from './hooks'

const FLAGS = ['auto_accept', 'remind_driver', 'notify_office_overdue', 'block_departure', 'salary_in_trip'] as const

/** Правила сдачи отчёта: срок, автоприёмка, напоминания, запрет выезда. Изменения сохраняются сразу. */
export function ReportRules() {
  const { t } = useTranslation()
  const { session } = useSession()
  const canEdit = Boolean(session?.permissions.includes('drivers.update'))
  const query = useReportSettings()
  const save = useSaveRatingSettings()
  const [days, setDays] = useState<string | null>(null)
  if (query.isPending) return <Spinner />
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  const s = query.data
  const value = days ?? String(s.report_due_days)
  return (
    <Card className="space-y-3 p-4" data-testid="report-flow-settings">
      <h2 className="text-sm font-semibold">{t('reports.money.flowTitle')}</h2>
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      <div className="max-w-xs">
        <TextField label={t('reports.money.dueDays')} inputMode="numeric" disabled={!canEdit} value={value}
          onChange={(e) => { setDays(e.target.value.replace(/\D/g, '')) }}
          onBlur={() => { if (days !== null && Number(days) >= 1 && Number(days) !== s.report_due_days) save.mutate({ report_due_days: Number(days) }, { onSuccess: () => { setDays(null) } }) }} />
      </div>
      {FLAGS.map((key) => (
        <div key={key}>
          <Checkbox label={t(`reports.money.flow.${key}`)} checked={Boolean(s[key])} disabled={save.isPending || !canEdit} onChange={(e) => { save.mutate({ [key]: e.target.checked }) }} />
          <p className="mt-0.5 pl-12 text-xs text-muted">{t(`reports.money.flow.${key}Hint`)}</p>
        </div>
      ))}
      <TripMoneyRules settings={s} disabled={save.isPending || !canEdit} onSave={(body) => { save.mutate(body) }} />
    </Card>
  )
}
