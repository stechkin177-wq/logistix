import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'
import { digits, sum } from '../../shared/format/sum'
import { Badge, type Tone } from '../../shared/ui/Badge'
import type { Report, ReportField, ReportStatus } from './types'

export const STATUS_TONE: Record<ReportStatus, Tone> = { draft: 'neutral', submitted: 'info', accepted: 'success', rejected: 'danger' }

export function StatusBadge({ status }: { status: ReportStatus }) {
  const { t } = useTranslation()
  return <Badge tone={STATUS_TONE[status]}>{t(`reports.status.${status}`)}</Badge>
}

export function totalsText(report: Report): string {
  const parts = Object.entries(report.totals.by_currency).map(([cur, sum]) => `${sum.toLocaleString('ru-RU')} ${cur}`)
  if (report.totals.liters > 0) parts.push(`${String(report.totals.liters)} л`)
  return parts.join(' · ')
}

function valueText(field: ReportField, v: string | boolean | undefined, yes: string, no: string): string {
  if (v === undefined || v === '') return '-'
  if (field.kind === 'yesno') return v === true || v === 'true' ? yes : no
  return String(v)
}

/** Только чтение: значения формы (по снимку формы на момент отправки) и строки расходов. */
export function ReportView({ report }: { report: Report }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const schema = report.schema ?? []
  const values = report.values ?? {}
  const lines = report.lines ?? []
  return (
    <div className="space-y-4" data-testid="report-view">
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {schema.map((f) => (
          <div key={f.code}>
            <dt className="text-xs text-muted">{f.label}</dt>
            <dd className="text-sm">{valueText(f, values[f.code], t('common.yes'), t('common.no'))}</dd>
          </div>
        ))}
      </dl>
      <section>
        <h3 className="mb-1 text-sm font-semibold">{t('reports.lines.title')}</h3>
        {lines.length === 0 ? <p className="text-sm text-muted">{t('reports.lines.empty')}</p> : (
          <ul className="divide-y divide-line rounded-card border border-line">
            {lines.map((l, i) => (
              <li key={l.id ?? i} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span className="min-w-0">
                  {date(l.spent_on)} · {l.kind === 'fuel' ? `${t(l.fuel_card ? 'driver.money.fuelCard' : 'reports.lines.fuel')}${l.reefer ? `, ${t('driver.money.reefer').toLowerCase()}` : ''}` : l.category_name}{[l.note, l.city].filter(Boolean).map((x) => ` · ${x ?? ''}`).join('')}{l.country ? ` · ${l.country}` : ''}
                  {l.source === 'sheet' ? <span className="ml-1 text-xs text-muted">({t('reports.driver.fromSheet')})</span> : null}
                  {l.driver_edited ? <span className="block text-xs text-amber-800 dark:text-amber-300">{t('reports.office.edited', { value: l.read_value?.amount ?? '-' })}</span> : null}
                  {(l.flags ?? []).length > 0 ? <span className="block text-xs text-muted">{t(l.driver_confirmed ? 'reports.office.confirmed' : 'reports.office.doubt', { reasons: (l.flags ?? []).join('; ') })}</span> : null}
                </span>
                <span className="flex items-center gap-2 font-medium tabular-nums">{[l.liters ? t('reports.driver.litersShort', { value: digits(l.liters) }) : '', l.fuel_card ? '' : sum(l.amount, l.currency)].filter(Boolean).join(' · ')}{l.transferred ? <Badge tone="success">{t('reports.lines.transferred')}</Badge> : null}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {(report.moves ?? []).length > 0 ? (
        <section data-testid="report-moves">
          <h3 className="mb-1 text-sm font-semibold">{t('reports.trip.moves')}</h3>
          <ul className="divide-y divide-line rounded-card border border-line text-sm">
            {(report.moves ?? []).map((m) => (
              <li key={m.id} className="flex flex-wrap justify-between gap-2 p-2">
                <span>{date(m.on)} · {t(m.kind === 'exchange' ? 'driver.money.exchange' : `driver.money.kinds.${m.kind}`)}{m.note ? ` · ${m.note}` : ''}</span>
                <span className="font-medium tabular-nums">{sum(m.amount, m.currency)}{m.to_currency ? ` → ${sum(m.to_amount, m.to_currency)}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {(report.cash_entries ?? []).length > 0 ? (
        <section data-testid="report-cash">
          <h3 className="mb-1 text-sm font-semibold">{t('reports.cash.title')}</h3>
          <ul className="divide-y divide-line rounded-card border border-line text-sm">{(report.cash_entries ?? []).map((e) => <li key={e.id} className="p-2">{e.text}</li>)}</ul>
        </section>
      ) : null}
    </div>
  )
}
