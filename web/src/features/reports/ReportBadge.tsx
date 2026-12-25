import { useTranslation } from 'react-i18next'
import { Badge } from '../../shared/ui/Badge'
import { StatusBadge } from './ReportView'
import type { Report } from './types'

/** Состояние отчёта словами для решения: «Не сходится», «Проверить»; у остальных - обычный статус. */
export function ReportBadge({ report }: { report: Pick<Report, 'status' | 'warnings'> }) {
  const { t } = useTranslation()
  if (report.status !== 'submitted') return <StatusBadge status={report.status} />
  return (report.warnings ?? 0) > 0 ? <Badge tone="danger">{t('reports.state.wrong')}</Badge> : <Badge tone="info">{t('reports.state.check')}</Badge>
}
