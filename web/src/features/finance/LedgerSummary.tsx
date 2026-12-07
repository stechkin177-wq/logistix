import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Stat } from '../../shared/ui/Stat'
import { Scale, TrendingDown, Wallet } from '../../shared/ui/icons'
import { useLedgerSummary } from './ledgerHooks'
import type { ExpenseScope } from './ledgerTypes'

/** Какому виду расхода относится запись: перевозчику, рейсу своего транспорта или прочее. */
export function expenseScopeOf(e: { kind: string; trip: unknown }): ExpenseScope {
  if (e.kind === 'carrier_transport') return 'carrier'
  return e.trip ? 'trip' : 'other'
}

/**
 * Мини-дашборд над таблицей «Доходы»/«Расходы»: доход, расход и разница за выбранный период (даты фильтра)
 * в базовой валюте. Расход разбит по видам; виды зависят от тарифа (перевозчикам - экспедирование, рейсы -
 * автопарк/водители), сервер отдаёт только доступные в `scopes`.
 */
export function LedgerSummary({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const summary = useLedgerSummary({ date_from: dateFrom, date_to: dateTo }).data
  if (!summary || !Array.isArray(summary.scopes)) return null
  const cur = summary.base_currency?.code
  const fmt = (v: string) => money(v, cur)
  const parts = summary.scopes
    .map((s) => ({ scope: s, value: summary.expense_by_scope[s] }))
    .filter((p) => p.value !== undefined && Number(p.value) !== 0)
  const period = dateFrom || dateTo ? `${dateFrom.split('-').reverse().join('.') || '…'} – ${dateTo.split('-').reverse().join('.') || '…'}` : t('finance.ledger.summary.allTime')
  return (
    <section aria-label={t('finance.ledger.summary.title')} className="space-y-2">
      <p className="text-xs text-muted">{t('finance.ledger.summary.title')} · {period}</p>
      <div className="grid grid-cols-1 items-stretch gap-2 sm:grid-cols-3">
        <Stat
          icon={Wallet}
          label={t('finance.ledger.summary.income')}
          value={fmt(summary.income)}
          sub={Number(summary.income_planned) > 0 ? t('finance.ledger.summary.planned', { value: fmt(summary.income_planned) }) : undefined}
        />
        <Stat
          icon={TrendingDown}
          label={t('finance.ledger.summary.expense')}
          value={fmt(summary.expense)}
          sub={parts.length > 1 ? parts.map((p) => `${t(`finance.ledger.scope.${p.scope}`)}: ${fmt(p.value ?? '0')}`).join(' · ') : undefined}
        />
        <Stat
          icon={Scale}
          label={t('finance.ledger.summary.difference')}
          value={fmt(summary.difference)}
          tone={Number(summary.difference) < 0 ? 'danger' : undefined}
        />
      </div>
      {summary.without_base > 0 ? (
        <Banner kind="warning">{t('finance.ledger.summary.withoutBase', { count: summary.without_base })}</Banner>
      ) : null}
    </section>
  )
}
