import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { ClipboardCheck, ClipboardList, Coins, CreditCard, ReceiptText, Send, TrendingDown, TrendingUp, Users } from '../../shared/ui/icons'
import { LinkRows, type LinkRow } from '../../shared/ui/LinkRows'
import { Spinner } from '../../shared/ui/Spinner'
import { DebtsExcludedHint } from './DebtsExcludedHint'
import { useDebts, useFinanceSummary, useReadyInvoices } from './hooks'
import { useFinanceEngine } from './ledgerHooks'
import { useShortMoney } from './profit'

const dm = (iso: string) => iso.split('-').reverse().slice(0, 2).join('.')

/** «Финансы» на телефоне: кто кому должен и по строке на каждый раздел. */
export function MoneyPhone() {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { session, hasModule } = useSession()
  const { engine } = useFinanceEngine()
  const [params, setParams] = useSearchParams()
  const forwarding = hasModule('forwarding')
  const kind = forwarding && params.get('kind') === 'carriers' ? 'carriers' : 'clients'
  const f = useFinanceSummary().data
  const ready = useReadyInvoices().data?.count ?? 0
  const debts = useDebts(kind)
  const base = f?.base_currency
  const cur = base ?? f?.debts_currency ?? f?.currency
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: session?.company.timezone }).format(new Date())
  const late = (iso: string) => Math.round((Date.parse(today) - Date.parse(iso)) / 86_400_000)
  const amount = (d: { balance_base?: string; balance_kzt: string }) => d.balance_base ?? d.balance_kzt
  const rows = (debts.data?.results ?? []).filter((d) => Number(amount(d)) !== 0)
    .sort((a, b) => (a.next_due ?? '9').localeCompare(b.next_due ?? '9') || Number(amount(b)) - Number(amount(a)))
  const box = (on: boolean) => `block min-w-0 rounded-card border bg-surface px-3 py-3 text-left shadow-card ${on ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line'}`
  const sum = (label: string, value: string | undefined, alarm = false) => (
    <>
      <span className="block text-sm text-muted">{label}</span>
      <span className={`block whitespace-nowrap text-[17px] font-bold tracking-tight tabular-nums ${alarm && Number(value ?? 0) > 0 ? 'text-red-700 dark:text-red-400' : 'text-ink'}`}>{value === undefined ? '…' : short(value, cur)}</span>
    </>
  )
  const tab = (key: string) => `/finance?tab=${key}`
  const main: LinkRow[] = [
    ...(ready > 0 ? [{ key: 'ready', icon: Send, label: t('finance.ready.title'), sub: t('nav.menuNote.ready', { count: ready }), to: '/finance/ready' }] : []),
    { key: 'invoices', icon: ReceiptText, label: t('finance.tabs.invoices'), to: tab('invoices') },
    { key: 'payments', icon: CreditCard, label: t('finance.tabs.payments'), to: tab('payments') },
    { key: 'profit', icon: TrendingUp, label: t('dashboard.profit'), sub: f ? short(f.month_profit_kzt, f.currency) : undefined, to: '/finance/profit' },
    ...(hasModule('drivers') ? [{ key: 'payroll', icon: Users, label: t('reports.tabs.payroll'), to: '/reports?tab=payroll' }] : []),
  ]
  const rest: LinkRow[] = [
    { key: 'operations', icon: ClipboardList, label: t('finance.tabs.operations'), to: tab('operations') },
    ...(engine === 'new' ? [
      { key: 'incomes', icon: TrendingUp, label: t('finance.tabs.incomes'), to: tab('incomes') },
      { key: 'expenses', icon: TrendingDown, label: t('finance.tabs.expenses'), to: tab('expenses') },
    ] : []),
    { key: 'reconcile', icon: ClipboardCheck, label: t('finance.tabs.reconcile'), to: tab('reconcile') },
    { key: 'rates', icon: Coins, label: t('finance.tabs.rates'), to: tab('rates') },
  ]
  return (
    <div className="space-y-4">
      <h1 className="sr-only">{t('nav.finance')}</h1>
      <div className="grid grid-cols-2 gap-2.5">
        {forwarding ? (['clients', 'carriers'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} className={box(kind === k)} onClick={() => { setParams(k === 'carriers' ? { kind: k } : {}, { replace: true }) }}>
            {k === 'clients' ? sum(t('dashboard.hero.owedToUs'), base ? f.client_debt_base : f?.client_debt_kzt) : sum(t('dashboard.hero.weOwe'), base ? f.payable_base : f?.payable_kzt)}
          </button>
        )) : (
          <>
            <div className={box(false)}>{sum(t('dashboard.hero.owedToUs'), base ? f.client_debt_base : f?.client_debt_kzt)}</div>
            <Link to="/finance?tab=invoices&status=overdue&direction=out" className={box(false)}>{sum(t('finance.tiles.overdue'), base ? f.overdue_base : f?.overdue_kzt, true)}</Link>
          </>
        )}
      </div>
      {base ? <DebtsExcludedHint excluded={debts.data?.excluded} /> : null}
      {debts.isError ? <Banner kind="error">{errorMessage(debts.error, t)}</Banner> : debts.isPending ? <Spinner label={t('common.loading')} /> : rows.length === 0 ? (
        <p className="rounded-card border border-line bg-surface px-4 py-5 text-center text-sm text-muted shadow-card">{t(kind === 'clients' ? 'finance.phone.noDebts' : 'finance.phone.noPayable')}</p>
      ) : (
        <ul aria-label={t('finance.tabs.debts')} className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">
          {rows.map((d) => {
            const days = d.next_due ? late(d.next_due) : 0
            const limit = Number(d.limit_usage_pct ?? 0)
            return (
              <li key={d.id}>
                <Link to={`/finance?tab=invoices&withBalance=1&${kind === 'clients' ? 'client' : 'carrier'}=${String(d.id)}`} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{d.name}</span>
                    {d.next_due || limit > 0 ? (
                      <span className={`block truncate text-[13px] ${days > 0 ? 'text-red-700 dark:text-red-400' : 'text-muted'}`}>
                        {[d.next_due ? (days > 0 ? t('finance.phone.late', { count: days }) : t('finance.phone.until', { date: dm(d.next_due) })) : '', limit > 0 ? t('finance.phone.limit', { pct: Math.round(limit) }) : ''].filter(Boolean).join(', ')}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-sm font-bold tabular-nums">{short(amount(d), cur)}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <LinkRows label={t('finance.tabsLabel')} rows={main} />
      <LinkRows label={t('finance.phone.more')} rows={rest} />
    </div>
  )
}
