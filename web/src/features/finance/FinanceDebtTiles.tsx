import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { financePeriodQuery, usePeriod } from '../dashboard/profitPeriod'
import { useFinanceSummary } from './hooks'

/** Плитки вверху раздела «Финансы»: сколько должны клиенты, сколько просрочено и сколько должны мы. */
export function FinanceDebtTiles() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session, hasModule } = useSession()
  const [period] = usePeriod()
  const f = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  if (!f) return null
  const base = f.base_currency
  const cur = base ?? f.debts_currency ?? f.currency
  const tiles = [
    { key: 'clients', label: t('finance.tiles.clientsOwe'), value: base ? f.client_debt_base : f.client_debt_kzt, to: '/finance?tab=debts', tone: 'text-amber-700 dark:text-amber-300' },
    { key: 'overdue', label: t('finance.tiles.overdue'), value: base ? f.overdue_base : f.overdue_kzt, to: '/finance?tab=invoices&status=overdue&direction=out', tone: 'text-red-600 dark:text-red-400' },
    ...(hasModule('forwarding') ? [{ key: 'we', label: t('finance.tiles.weOwe'), value: base ? f.payable_base : f.payable_kzt, to: '/finance?tab=debts&kind=carriers', tone: '' }] : []),
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {tiles.map((tile) => (
        <Link key={tile.key} to={tile.to} className="rounded-card border border-line bg-surface px-4 py-3 shadow-card transition-colors hover:border-brand-400">
          <span className="block text-sm text-muted">{tile.label}</span>
          <span className={`block text-xl font-semibold tabular-nums ${Number(tile.value ?? 0) > 0 ? tile.tone : ''}`}>{money(tile.value ?? '0', cur)}</span>
        </Link>
      ))}
    </div>
  )
}
