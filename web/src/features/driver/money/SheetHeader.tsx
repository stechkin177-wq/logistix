import { useTranslation } from 'react-i18next'
import { Card } from '../../../shared/ui/Card'
import type { SheetHeader } from '../../reports/types'

/** Шапка листа: что прочитано (одометр, топливо, моточасы, деньги) - для сверки глазами. */
export function HeaderSummary({ header }: { header: SheetHeader }) {
  const { t } = useTranslation()
  const money = (m?: Record<string, number | string>) => (m ? Object.entries(m).map(([c, v]) => `${String(v)} ${c}`).join(', ') : '')
  const rows: [string, string][] = [
    [t('reports.driver.header.startKm'), String(header.start_odometer_km ?? '')],
    [t('reports.driver.header.endKm'), String(header.end_odometer_km ?? '')],
    [t('reports.driver.header.fuelTractor'), String(header.remaining_fuel_tractor_l ?? '')],
    [t('reports.driver.header.fuelReefer'), String(header.remaining_fuel_reefer_l ?? '')],
    [t('reports.driver.header.hours'), String(header.reefer_engine_hours ?? '')],
    [t('reports.driver.header.cashReceived'), money(header.cash_received)],
    [t('reports.driver.header.cashRemaining'), money(header.cash_remaining)],
  ]
  const shown = rows.filter(([, v]) => v !== '')
  if (shown.length === 0) return null
  return (
    <Card className="p-3" data-testid="sheet-header">
      <h3 className="mb-1 text-sm font-semibold">{t('reports.driver.header.title')}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        {shown.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
      </dl>
    </Card>
  )
}
