export type FieldKind = 'text' | 'number' | 'yesno' | 'date' | 'choice'
export type ReportStatus = 'draft' | 'submitted' | 'accepted' | 'rejected'

export interface ReportField {
  code: string
  label: string
  kind: FieldKind
  required: boolean
  options: string[]
  id?: number
  is_active?: boolean
  is_system?: boolean
}

export interface ReportLine {
  id?: number
  kind: 'expense' | 'fuel'
  category: string
  category_name?: string
  amount: string
  currency: string
  liters: string | null
  spent_on: string
  note: string
  transferred?: boolean
  /** manual - внесена водителем, sheet - прочитана с отчётного листа */
  source?: 'manual' | 'sheet' | 'perdiem'
  /** ISO-код страны, где потрачено (с валютой не связан) */
  country?: string
  city?: string
  /** топливная карта компании: только литры, сумма ноль */
  fuel_card?: boolean
  /** топливо холодильной установки */
  reefer?: boolean
  /** что прочитал Gemini (правка водителя это не меняет) */
  read_value?: { amount?: string; liters?: string; spent_on?: string; currency?: string }
  flags?: string[]
  driver_edited?: boolean
  driver_confirmed?: boolean
  /** отправляется на сервер: водитель сверил сомнительное значение с листом */
  confirmed?: boolean
}

/** Приход и обмен денег рейса. carry (остаток прошлого рейса) и issued (выдал офис «на рейс») ведёт система. */
export interface ReportMove {
  id?: number
  kind: 'cash' | 'transfer' | 'exchange' | 'carry' | 'issued'
  amount: string
  currency: string
  to_amount: string | null
  to_currency: string | null
  on: string
  note: string
  source?: 'manual' | 'sheet' | 'system'
  unsure?: boolean
}

/** Данные рейса с телефона. days - только если водитель поправил расчёт по смене стран. */
export interface TripData {
  departed_on?: string
  arrived_on?: string
  fuel_left?: string
  fuel_left_reefer?: string
  route?: { country: string; on: string }[]
  days?: Record<string, number>
  remaining?: Record<string, string>
}

export interface DriverForm {
  chips: string[]
  countries: HandbookOption[]
  reefer: boolean
  last_currency: string
  departed_on: string | null
  arrived_on: string | null
  started: boolean
  completed: boolean
}

/** Валюта в таблице «Деньги рейса»: суммы - строки с двумя знаками. */
export interface MoneyRow {
  currency: string; carry: string; cash: string | null
  /** сколько из наличных выдал офис «на рейс» */
  issued?: string
  transfer: string; exchange: string; spent: string; adjust: string
  expected: string; remaining: string | null; diff: string
  state: 'ok' | 'lack' | 'debt' | 'excess' | 'ask_received' | 'ask_remaining'
  /** решение приёмки: сколько ушло в следующий рейс и в кассу */
  next_trip: string | null; desk: string | null
  /** записанный при приёмке долг компании водителю */
  own?: string | null
}
export interface TripPay {
  amount: number | null; currency: string | null; to_pay: number | null
  debts: { amount: number; currency: string }[]; shortages: { amount: number; currency: string }[]; advances?: { amount: number; currency: string }[]
  km?: number; days?: number; issues?: string[]
}

export interface ReportDocument {
  id: number
  doc_type: string
  doc_type_name: string
  status: 'processing' | 'done' | 'failed'
  error: string
  created_at: string
  has_file: boolean
  flags_count: number
}

export interface CheckFix {
  /** Значение шапки листа или строки отчёта, которое надо записать. */
  target: 'header' | 'line' | 'cash' | 'days' | 'move'
  key?: string
  line?: number
  field?: 'amount' | 'liters' | 'currency'
  /** Только у target cash: чью сумму «получено»/«остаток» правим. */
  currency?: string
  value?: string
}
export type CashKind = 'transfer' | 'expense' | 'exchange' | 'handover' | 'shortage' | 'own'
export interface CashEntry { id: number; kind: CashKind; text: string; auto: boolean; amount: string; currency: string }
export interface FixBody {
  set?: CheckFix
  delete_line?: number
  delete_move?: number
  resolve?: string
  undo_cash?: number
  cash?: { kind: CashKind; currency: string; amount: string; other_currency?: string; other_amount?: string }
}
/** Разница наличных по валюте: diff больше нуля - денег не хватает, меньше - лишние. */
export interface CashGap {
  currency: string; diff: string
  /** null - «получено» на листе пусто: офис вводит его сам, -diff - сколько выходит по расчёту. */
  received: string | null
  /** Сумма переводов водителю с листа в этой валюте. */
  transfer?: string | null
  /** null - остаток на листе не указан: офис вводит его сам, diff - сколько должно остаться. */
  remaining: string | null
  entries: CashEntry[]
  hints: { text: string; label: string; body: FixBody }[]
}
/** Строка принятого отчёта, где лист или цена литра говорят о другой валюте. */
export interface CurrencyDoubt {
  line: number; report: number; trip_number: string; driver_name: string; title: string; date: string
  amount: string; currency: string; options: string[]; reason: string; booked: boolean
}
export interface CurrencyFixResult { fixed: number; returned: string[]; errors: { trip_number: string; detail: string }[] }
export interface CheckOption { label: string; resolve?: boolean; set?: CheckFix; delete_line?: number; delete_move?: number }
export interface ReportCheck {
  code: string; level: 'warning' | 'info'; message: string; path?: string
  key?: string; title?: string; line?: number; actionable?: boolean; resolved?: boolean
  options?: CheckOption[]
  cash?: CashGap
  edit?: { target: 'header' | 'line'; key?: string; line?: number; field?: 'amount' | 'liters' }
}

export interface SheetHeader {
  start_odometer_km?: number | string
  end_odometer_km?: number | string
  remaining_fuel_tractor_l?: number | string
  remaining_fuel_reefer_l?: number | string
  reefer_engine_hours?: number | string
  cash_received?: Record<string, number | string>
  cash_remaining?: Record<string, number | string>
}

export type ReportValues = Record<string, string | boolean>

export interface Report {
  id: number
  /** выданные водителю авансы по рейсу (в карточке отчёта) */
  advances?: Advance[]
  /** Чем объяснена разница наличных. */
  cash_entries?: CashEntry[]
  status: ReportStatus
  trip_id: number
  trip_number: string
  /** «Алматы → Москва» - в списке отчётов */
  route?: string
  driver_name: string
  vehicle_plate: string
  submitted_at: string | null
  reviewed_at: string | null
  review_note: string
  /** сколько раз отчёт возвращали водителю; >0 и «на проверке» - водитель исправил и сдал снова */
  returns_count?: number
  reviewed_by_name?: string
  updated_at?: string
  /** Принятый отчёт убран в архив. */
  archived?: boolean
  /** замечания сверки на момент сдачи: обязательные к проверке и к сведению */
  warnings?: number
  notes?: number
  totals: { by_currency: Record<string, number>; liters: number }
  values?: ReportValues
  schema?: ReportField[]
  lines?: ReportLine[]
  documents?: ReportDocument[]
  sheet_header?: SheetHeader
  checks?: ReportCheck[]
  moves?: ReportMove[]
  trip_data?: TripData
  /** дни в странах: по ним считаются командировочные */
  days?: Record<string, number>
  money?: MoneyRow[]
  /** только офису с правом на финансы */
  salary?: TripPay | null
}

export interface HandbookOption { code: string; name: string }

export interface DriverReportData {
  form: DriverForm
  fields: ReportField[]
  categories: HandbookOption[]
  currencies: HandbookOption[]
  report: Report
}

export interface ReportList { results: Report[]; counts: Partial<Record<ReportStatus, number>>; /** Всего принятых (или в архиве): в results они приходят частями. */ closed_total?: number }

export interface Period { from: string; to: string }
export type Money = Record<string, number>

export interface TripCost {
  trip_id: number; trip_number: string; driver_name: string
  expenses: Money; pending: Money; categories: Money; km: number
  per_km: { currency: string; value: number } | null
}
export interface PayrollTrip { trip_id: number; trip_number: string; completed_on: string; km: number; days: number; amount?: number; issues: ('no_km' | 'no_start' | 'no_report')[] }
/** Аванс, недостача или свои деньги водителя; converted - в валюте ставки (null - нет курса, в расчёт не вошло). */
export interface PayrollHeld { kind: 'advance' | 'shortage' | 'own' | 'carry'; id: number; date: string; amount: number; currency: string; note: string; trip_number: string; converted: number | null; rate: string | null }
export interface PayrollRow {
  driver_id: number; driver_name: string; trips: number; km: number; days: number
  currency: string | null; rate: DriverRate; accrued: number | null; to_pay: number | null
  advances: Money; shortages: Money; own: Money
  advances_total: number | null; shortages_total: number | null; own_total: number | null
  /** Перенос с прошлого месяца: минус - долг водителя, плюс - недоплата ему. */
  carry_total: number | null
  /** Что остаётся после выплаты (без выплаты - то же, что to_pay). */
  left: number | null
  payout: { id: number; amount: number; paid_on: string } | null
  no_rate_for: Money; trip_rows: PayrollTrip[]; held: PayrollHeld[]; issues: number
}
/** Деньги рейса в базовой валюте компании; суммы - строки с двумя знаками. */
export type TripSalary =
  | { state: 'later' | 'no_rate' | 'off' }
  | { state: 'ok'; amount: string; currency: string; /** null - нет курса */ value: string | null; km: number; days: number; per_km: string; per_day: string; per_trip: string; issues: string[] }
export interface TripMoney {
  currency: string; completed: boolean
  income: { order_id: number; order_number: string; /** на сколько рейсов поделён заказ */ parts: number; value: string }[]
  income_total: string
  costs: { kind: 'carrier' | 'expense' | 'orders'; title: string; value: string }[]
  salary: TripSalary | null
  costs_total: string; profit: string | null; margin_pct: string | null
  issues: { code: 'pending' | 'no_report' | 'no_fx' | 'double_salary' | 'hidden'; sums?: Record<string, string> }[]
}
export interface DriverRate { driver_id: number; driver_name: string; per_km: string; per_day: string; per_trip: string; currency: string; since?: string | null }
/** salary - вычтется из зарплаты; trip - прибавится к деньгам рейса, водитель за них отчитается. */
export type AdvancePurpose = 'salary' | 'trip'
export interface Advance { id: number; driver_id: number; driver_name: string; trip_id: number | null; trip_number: string; amount: string; currency: string; given_on: string; note: string; purpose?: AdvancePurpose }
export interface RatingRow {
  driver_id: number; driver_name: string; trips: number; km: number; evaluated: number; on_time: number; clean: number
  score: number | null; l_per_100km: number | null
}
export interface RatingSettings {
  report_due_days: number; weight_on_time: number; weight_clean: number
  /** отчёт без замечаний сверки принимается и переносится в учёт сам */
  auto_accept?: boolean
  remind_driver?: boolean
  notify_office_overdue?: boolean
  /** просроченный отчёт запрещает водителю «Выехал» в новый рейс */
  block_departure?: boolean
  /** начисленная зарплата водителя входит в расходы и прибыль рейса */
  salary_in_trip?: boolean
  /** страны рейсов и суточные в день; водитель сумм не видит */
  countries?: { code: string; name: string; amount: string; currency: string }[]
  /** кнопки быстрой записи расхода */
  main_expenses?: string[]
}
