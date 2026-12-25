import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Tabs } from '../../shared/ui/Tabs'
import { DebtsTab } from './DebtsTab'
import { ExpensesTab } from './ExpensesTab'
import { IncomesTab } from './IncomesTab'
import { useFinanceEngine } from './ledgerHooks'
import { InvoicesTab } from './InvoicesTab'
import { OperationsTab } from './OperationsTab'
import { PaymentsTab } from './PaymentsTab'
import { RatesTab } from './RatesTab'
import { ReconcileTab } from './ReconcileTab'
import { PageHeader } from '../../shared/ui/PageHeader'
import { FinanceDebtTiles } from './FinanceDebtTiles'
import { MoneyPhone } from './MoneyPhone'
import { useSearchParams } from 'react-router'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { ClipboardCheck, ClipboardList, Coins, CreditCard, ReceiptText, Scale, TrendingDown, TrendingUp, Wallet, type LucideIcon } from '../../shared/ui/icons'

const TAB_KEYS = ['invoices', 'payments', 'operations', 'debts', 'reconcile', 'rates', 'incomes', 'expenses'] as const
/** Доходы и расходы показываются только при engine = new. */
const NEW_ONLY: TabKey[] = ['incomes', 'expenses']
type TabKey = (typeof TAB_KEYS)[number]

const PANELS: Record<TabKey, () => ReactNode> = {
  invoices: () => <InvoicesTab />,
  payments: () => <PaymentsTab />,
  operations: () => <OperationsTab />,
  debts: () => <DebtsTab />,
  reconcile: () => <ReconcileTab />,
  rates: () => <RatesTab />,
  incomes: () => <IncomesTab />,
  expenses: () => <ExpensesTab />,
}

const TAB_ICONS: Record<TabKey, LucideIcon> = {
  invoices: ReceiptText, payments: CreditCard, operations: ClipboardList, debts: Scale, reconcile: ClipboardCheck, rates: Coins, incomes: TrendingUp, expenses: TrendingDown,
}

const SCHEMA = { tab: codecs.oneOf(TAB_KEYS, 'invoices') }

/** Финансы: вкладки раздела; выбранная вкладка хранится в адресе (?tab=). */
export function FinancePage() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA)
  const { engine } = useFinanceEngine()
  const visible = TAB_KEYS.filter((key) => engine === 'new' || !NEW_ONLY.includes(key))
  const active: TabKey = visible.includes(state.tab) ? state.tab : 'invoices'
  const [params] = useSearchParams()
  const isMobile = useIsMobile()
  // телефон: первый экран - долги и строки разделов, раздел открывается отдельно со стрелкой назад
  if (isMobile) {
    if (!params.has('tab') || active === 'debts') return <MoneyPhone />
    return (
      <div className="space-y-3">
        <PageHeader icon={TAB_ICONS[active]} title={t(`finance.tabs.${active}`)} back={{ to: '/finance', label: t('nav.finance') }} />
        {PANELS[active]()}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <PageHeader icon={Wallet} title={t('nav.finance')} hint="finance" />
      <FinanceDebtTiles />
      <Tabs
        label={t('finance.tabsLabel')}
        active={active}
        variant="pills" pinned
        tabs={visible.map((key) => ({ key, label: t(`finance.tabs.${key}`), icon: TAB_ICONS[key] }))}
        onChange={(tab) => { setState({ tab: tab as TabKey }) }}
      />
      <div role="tabpanel" id={`panel-${active}`} aria-labelledby={`tab-${active}`}>
        {PANELS[active]()}
      </div>
    </div>
  )
}
