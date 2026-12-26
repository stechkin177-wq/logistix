import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import type { Haul } from '../company/haul'
import { periodQuery, usePeriod } from '../dashboard/profitPeriod'

export interface CostLine { kind: 'carrier' | 'expense' | 'orders' | 'salary'; title: string; value: string }
interface Part { trips: number; income: string; trip_costs: string; other_costs: string; profit: string }

/** Строка «Из чего сложилась»: рейс, заказ без рейса или поздняя сумма рейса, завершённого до границы. */
export interface ProfitRow {
  kind: 'trip' | 'order' | 'late'
  id: number
  to_order: boolean
  number: string
  date: string | null
  haul: Haul | 'rest'
  plate: string
  driver: string
  carrier: string
  preliminary: 'open' | 'report' | null
  income: string
  cost: string
  profit: string
  /** Сколько из рейса уже вошло в прежний расчёт до границы. */
  earlier: string | null
}

export interface ProfitExpense { id: number; date: string; title: string; category: string; value: string; plate: string; trip: string }

export interface FullProfit {
  period_from: string
  period_to: string
  full_from: string
  full: true
  /** Часть периода до границы: считается по-прежнему. */
  old: { to: string; income: string; cost: string; profit: string } | null
  currency: string
  profit: string
  margin_pct: string | null
  income: string
  trip_costs: string
  other_costs: string
  costs: CostLine[]
  other: { title: string; value: string }[]
  parts: { own: Part; hired: Part; rest: Part }
  trips: number
  preliminary: number
  /** Завершённые заказы с незакрытым рейсом: их прибыль ещё не вошла ни в один месяц. */
  /** Расходы «Водитель» без рейса при начисленной зарплате: похоже, она посчитана дважды. */
  salary_twice?: string
  waiting?: { count: number; orders: { id: number; number: string }[] }
  no_fx: Record<string, string>
  rows?: ProfitRow[]
  hidden?: { count: number; income: string; cost: string; profit: string } | null
  expenses?: ProfitExpense[]
}

export type ProfitData = FullProfit | { period_from: string; period_to: string; full_from: string; full: false }

/** Прибыль выбранного периода; до даты начала полной прибыли - full: false (считается по-прежнему). */
export function useProfit(rows = false) {
  const { session, hasModule, hasPermission } = useSession()
  const [period] = usePeriod()
  const query = { ...periodQuery(period, session?.company.timezone ?? 'UTC'), ...(rows ? { rows: '1' } : {}) }
  return useQuery({
    queryKey: ['dashboard', 'profit', query],
    queryFn: ({ signal }) => api.get<ProfitData>('/dashboard/profit/', query, { signal }),
    enabled: hasModule('finance') && hasModule('logistics') && hasPermission('finance.view'),
  })
}

/** Сумма без копеек, если их нет: в строках и формулах под цифрой. */
export function useShortMoney() {
  const { money } = useFormat()
  return (value: string, currency?: string) => money(value, currency).replace(/,00(?=\D*$)/, '')
}

/** Рентабельность с одним знаком: «45,6», ровная - без дроби. */
export const pct = (value: string) => (Math.round(Number(value) * 10) / 10).toFixed(1).replace('.', ',').replace(/,0$/, '')

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
export const dmy = (iso: string) => iso.split('-').reverse().join('.')

/** «Прибыль за январь» и «Рейсы, завершённые в январе»; для других периодов - даты. */
export function useProfitTitles(from: string | undefined, to: string | undefined) {
  const { t, i18n } = useTranslation()
  if (!from || !to) return { profit: t('dashboard.profit'), trips: '' }
  const [y = 0, m = 1, d = 1] = from.split('-').map(Number)
  if (d === 1 && to === `${from.slice(0, 8)}${String(lastDay(y, m)).padStart(2, '0')}`) {
    let month = new Intl.DateTimeFormat(i18n.language, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)))
    const year = y === new Date().getFullYear() ? '' : ` ${String(y)}`
    const profit = t('finance.profit.month', { month: month + year })
    if (i18n.language.startsWith('ru')) month = `${month.replace(/[ьй]$/, '')}е`
    return { profit, trips: t('finance.profit.tripsMonth', { month: month + year }) }
  }
  const range = `${dmy(from)} – ${dmy(to)}`
  return { profit: t('finance.profit.range', { range }), trips: t('finance.profit.tripsRange') }
}

/** Подписи расходов рейса без повторов: «топливо, дороги, зарплата водителя». */
export function useCostName() {
  const { t } = useTranslation()
  return (c: Pick<CostLine, 'kind' | 'title'>) =>
    c.kind === 'carrier' ? t('reports.tripMoney.carrierPay')
      : c.kind === 'salary' ? t('reports.tripMoney.salary')
        : c.kind === 'orders' ? t('reports.tripMoney.orders')
          : c.title || t('finance.profit.otherCosts')
}
