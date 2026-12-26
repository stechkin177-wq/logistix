/** Типы ответов /api/finance/* (суммы - строки Decimal, как их отдаёт бэкенд). */
import type { ExcludedBase } from '../../shared/api/types'
import type { Paginated } from '../../shared/ui/Pagination'

export interface CurrencyRef {
  id: number
  code: string
  name: string
}

export interface Rate {
  id: number
  currency: CurrencyRef
  date: string
  rate: string
  /** «Свой курс» перекрывает официальный в расчётах; официальный остаётся в ленте. */
  is_own: boolean
  source: 'official' | 'own'
  note: string
  created_at: string
}

export interface RatePayload {
  currency: number
  date: string
  rate: string
  is_own?: boolean
  note?: string
}

export interface RateFilters {
  currency: number | null
  source?: 'official' | 'own' | ''

  page: number
  pageSize: number
}

export type InvoiceDirection = 'out' | 'in'
export type InvoiceStatus = 'draft' | 'issued' | 'partial' | 'paid' | 'overdue' | 'cancelled'

export interface InvoiceItem {
  id: number
  title: string
  amount_net: string
  /** Сумма, как её ввели «с НДС»; null - позиция введена без НДС. */
  amount_gross?: string | null
  /** Услуга заказа; null - ручная строка без услуги. */
  line: number | null
  manual: boolean
  quantity: string
  unit: string
  /** Цена за единицу без НДС; у услуг заказа null. */
  unit_price: string | null
  /** Своя ставка НДС позиции; null - ставка счёта. */
  vat_rate: { id: number; code: string; name: string } | null
}

export interface Invoice {
  id: number
  direction: InvoiceDirection
  number: string
  external_number: string
  status: 'draft' | 'issued' | 'cancelled'
  display_status: InvoiceStatus
  client: { id: number; name: string } | null
  carrier: { id: number; name: string } | null
  order: { id: number; number: string } | null
  trip: { id: number; number: string } | null
  currency: CurrencyRef
  vat_rate: { id: number; code: string; name: string }
  issue_date: string | null
  due_date: string | null
  rate_to_kzt: string | null
  totals: { net: string; vat: string; gross: string }
  paid: string
  balance: string
  comment: string
  contract: { id: number; number: string; date: string } | null
  composed_by: { id: number; name: string } | null
  legal_entity: { id: number; name: string } | null
  /** Язык печатной формы; пусто - язык компании. */
  language: InvoiceLanguage
  /** Шаблон печатной формы; null - «подобрать» (активный по языку). */
  print_template: { id: number; name: string } | null
  delay_days: number | null
  price_mode: PriceMode
  no_stamps: boolean
  /** Часть разбивки фрахта на два счёта: общая группа и номер части (1 - до границы, 2 - после). */
  split: { group: string; part: number } | null
  items: InvoiceItem[]
  created_at: string
  updated_at?: string
  /** Счета перевозчика вместе с этим больше цены рейса (без НДС); только в ответе на один счёт. */
  over_trip?: { price: string; total: string } | null
  /** Только в ответе на создание с разбивкой: обе части. */
  siblings?: Invoice[]
}

export type InvoiceLanguage = '' | 'ru' | 'kk'
export type PriceMode = 'net' | 'gross'

export interface InvoiceOptions {
  splits: { code: string; parts: [number, number] }[]
  languages: InvoiceLanguage[]
  templates: { id: number; name: string; language: string; is_active: boolean }[]
}

export interface InvoiceListFilters {
  direction: InvoiceDirection | ''
  status: InvoiceStatus | ''
  /** «С остатком»: выставленные и не оплаченные полностью. */
  withBalance?: boolean
  client: number | null
  carrier: number | null
  order: number | null
  date_from: string
  date_to: string
  search: string
  page: number
  pageSize: number
}

export interface InvoiceItemPayload {
  title: string
  amount_net?: string
  /** При цене «с НДС»: введённая сумма, из неё сервер выводит сумму без НДС. */
  amount_gross?: string
  /** Услуга заказа; без поля - ручная строка (количество, единица, цена за единицу без НДС). */
  line?: number
  quantity?: string
  unit?: string
  unit_price?: string
  vat_rate?: number | null
}

export interface InvoicePayload {
  direction?: InvoiceDirection
  party?: number
  order?: number | null
  trip?: number | null
  currency?: number
  vat_rate?: number
  due_date?: string | null
  external_number?: string
  comment?: string
  items?: InvoiceItemPayload[]
  contract?: number | null
  composed_by?: number | null
  legal_entity?: number | null
  language?: InvoiceLanguage
  print_template?: number | null
  delay_days?: number | null
  price_mode?: PriceMode
  no_stamps?: boolean
  number?: string
  issue_date?: string | null
  split?: string
  split_suffixes?: [string, string]
}

export type PaymentMethod = 'bank' | 'cash' | 'offset' | 'other'

/** Статус записи в курсовых разницах (1.4.14): ok / нет базового курса записи / снимок в прежней базе. */
export type FxStatus = 'ok' | 'no_base_rate' | 'prior_base'

export interface Payment {
  id: number
  invoice: {
    id: number
    number: string
    direction: InvoiceDirection
    currency?: string
    /** Остаток по счёту сейчас; только в журнале оплат. */
    balance?: string | null
    party?: { id: number; name: string } | null
    order?: { id: number; number: string } | null
  }
  date: string
  amount: string
  rate_to_kzt: string
  rate_date?: string | null
  method: PaymentMethod
  payment_ref: string
  comment: string
  fx_difference_kzt: string
  created_at: string
  /** Новая модель (engine=new): снимок курса к базе и реализованная разница в базовой валюте. */
  base_currency?: string
  rate_to_base?: string | null
  invoice_rate_to_base?: string | null
  fx_realized_base?: string | null
  fx_status?: FxStatus
}

/** Итог реализованной курсовой разницы по оплатам фильтра; только в новой модели. */
export interface RealizedSummary {
  base_currency: string
  fx_realized_base: string
  by_direction: { out: string; in: string }
  is_partial: boolean
  excluded: {
    count: number
    prior_base: { count: number; by_currency: Record<string, string> }
    no_base_rate: { count: number; by_currency: Record<string, string> }
  }
}

/** Итог оплат по фильтру журнала: по валютам счетов, получено (out - счета клиентам) и выплачено (in). */
export interface PaymentsTotals {
  count: number
  by_currency: { currency: string; out: string; in: string }[]
}

export interface PaymentsFilters {
  direction: string
  method: string
  date_from: string
  date_to: string
  search: string
  page: number
  pageSize: number
}

export type PaymentsResponse = Paginated<Payment> & { summary?: RealizedSummary; totals?: PaymentsTotals }

export interface PaymentPayload {
  date: string
  amount: string
  method: PaymentMethod
  /** Курс вручную; пусто - курс на дату курса (по умолчанию дата платежа). */
  rate?: string
  rate_date?: string | null
  payment_ref?: string
  comment?: string
}

export interface ReconcileRow {
  order: { id: number; number: string }
  client: { id: number; name: string }
  date: string | null
  currency: string
  income: string
  invoiced: string
  income_diff: string
  income_ok: boolean
  expense: string
  received: string
  expense_diff: string
  expense_ok: boolean
  drafts: number
  profit?: string
  /** Маржа в процентах; null - дохода нет. */
  margin_pct?: string | null
}

export type ReconcileResponse = Paginated<ReconcileRow> & { summary: { checked: number; with_diff: number } }

export interface ReconcileFilters {
  date_from: string
  date_to: string
  tolerance: string
  only_diff: boolean
  /** Сверять расход с полученными счетами перевозчиков (только экспедитор). */
  expense?: boolean
  page: number
  pageSize: number
}

export interface OperationRow {
  id: number
  date: string
  order: { id: number; number: string }
  client: { id: number; name: string }
  title: string
  category: string
  income: string
  expense: string
  currency: string
  is_base: boolean
  /** Новая модель: current / prior_base (прежняя база) / no_rate; null в прежнем учёте. */
  base_status?: 'current' | 'prior_base' | 'no_rate' | null
}

export interface OperationsSummary {
  /** Валюта итогов (базовая валюта компании в новой модели, иначе KZT). Поля *_kzt - прежние имена. */
  currency?: string
  excluded?: ExcludedBase | null
  is_partial?: boolean
  income_kzt: string
  expense_kzt: string
  diff_kzt: string
  by_currency: Record<string, { income: string; expense: string; diff: string }>
  unconverted: number
}

export interface OperationsResponse {
  count: number
  next: string | null
  previous: string | null
  results: OperationRow[]
  summary: OperationsSummary
}

export interface OperationsFilters {
  date_from: string
  date_to: string
  category: string
  client: number | null
  order: number | null
  /** Поиск по названию услуги или номеру заказа. */
  search: string
  /** Только доходы или только расходы; пусто - все. */
  kind: '' | 'income' | 'expense'
  page: number
  pageSize: number
}

/** Применённый курс на дату отчёта (подсказка к эквиваленту). */
export interface AppliedRate {
  rate: string
  rate_date: string
  source: 'same' | 'direct' | 'via_kzt'
}

/** Исключённое из итогов базы по причине; суммы - в исходной валюте. */
export interface DebtsExcludedPart {
  count: number
  by_currency: Record<string, { open: string; overdue: string; equivalent_base: string }>
}

export interface DebtsExcluded {
  is_partial: boolean
  count: number
  /** Нет курса на дату отчёта. */
  no_rate: DebtsExcludedPart
  /** Счёт с курсом в прежней базовой валюте: в итог не входит, эквивалент справочно. */
  prior_base: DebtsExcludedPart
  /** У счёта нет базового курса: эквивалент есть, нереализованную разницу не считаем. */
  no_base_rate: DebtsExcludedPart
}

export interface DebtRow {
  id: number
  name: string
  issued_kzt: string
  paid_kzt: string
  balance_kzt: string
  overdue_kzt: string
  by_currency: Record<string, { issued: string; paid: string; balance: string }>
  /** Число выставленных счетов с остатком; нет в снимке закрытого периода. */
  invoices_count?: number
  /** Ближайший срок оплаты среди неоплаченных счетов. */
  next_due?: string | null
  credit_limit?: string
  limit_usage_pct?: string | null
  /** Новая модель (engine=new): остатки в исходных валютах и эквиваленты в базовой валюте. */
  balance?: Record<string, string>
  overdue?: Record<string, string>
  applied_rate?: Record<string, AppliedRate>
  balance_base?: string
  overdue_base?: string
  carrying_base?: string
  unrealized_diff?: string
  excluded?: DebtsExcluded
  is_partial?: boolean
}

export interface DebtsResponse {
  results: DebtRow[]
  base_currency?: string
  as_of?: string
  is_partial?: boolean
  excluded?: DebtsExcluded
}

export interface FinanceSummary {
  /** Валюта итога месяца; долги и курсовая разница - в debts_currency (KZT). */
  currency: string
  debts_currency?: string
  excluded?: ExcludedBase | null
  is_partial?: boolean
  client_debt_kzt: string
  overdue_kzt: string
  payable_kzt: string
  /** Период сводки (включительно); доход, расход и прибыль - за него, долги - на его конец. */
  period_from?: string
  period_to?: string
  income_kzt?: string
  expense_kzt?: string
  month_profit_kzt: string
  month_margin_pct: string | null
  fx_difference_kzt: string
  unconverted: number
  /** Новая модель: долги, просрочка и курсовые разницы в базовой валюте (реализованная и нереализованная раздельно). */
  base_currency?: string
  client_debt_base?: string
  overdue_base?: string
  payable_base?: string
  fx_realized_base?: string
  fx_realized_partial?: boolean
  fx_unrealized_base?: string
  fx_unrealized_clients_base?: string
  fx_unrealized_payables_base?: string
  debts_partial?: boolean
  debts_excluded?: DebtsExcluded
}

export interface TripExpenseData {
  trip: { id: number; number: string; carrier_price: string; /** Устаревший алиас carrier_price. */ price: string }
  orders: { order_id: number; order_number: string; lines: { id: number; title: string; expense: string }[] }[]
  suggestion: { order_id: number; amount: string }[]
}
