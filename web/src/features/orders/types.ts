export interface OrderPoint {
  id?: number
  kind: 'load' | 'unload'
  /** Место/компания точки (склад, терминал). */
  place?: string
  /** Окно «с» необязательно: у точки без времени null. */
  window_from: string | null
  window_to: string | null
  country: number | null
  country_name?: string | null
  city: string
  street: string
  method: number | null
  method_name?: string | null
  contact: string
  postal_code: string
  lat: string | null
  lng: string | null
  note: string
}

export type StopKind = 'load' | 'unload' | 'transit' | 'transfer' | 'customs'
export type StopStatus = 'planned' | 'arrived' | 'done' | 'skipped'

/** Остановка маршрута груза (stops): точка с порядком, видом, статусом и долями. */
export interface OrderStop extends Omit<OrderPoint, 'kind'> {
  kind: StopKind
  seq: number
  status: StopStatus
  arrived_at: string | null
  done_at: string | null
  weight_kg: string | null
  volume_m3: string | null
  pallets: number | null
}

/** Рейс, покрывающий отрезок маршрута груза (по неотменённым участкам). */
export interface CoverageTrip {
  id: number
  number: string
  status: string
}

/** Отрезок маршрута между соседними остановками и его покрытие участками рейсов. */
export interface CoverageSegment {
  from_stop: number
  to_stop: number
  from_seq: number
  to_seq: number
  covered: boolean
  legs: number[]
  trips: CoverageTrip[]
}

export interface RouteCoverage {
  segments: CoverageSegment[]
  uncovered: CoverageSegment[]
  fully_assigned: boolean
}

/** Маршрут груза: остановки и покрытие (route в ответе API груза). */
export interface ConsignmentRoute {
  stops: OrderStop[]
  coverage: RouteCoverage
}

export interface BoxesSummary {
  places: number
  weight_kg: string
  volume_m3: string
}

export interface OrderConsignment {
  id: number
  name: string
  weight_kg: string
  volume_m3: string
  pallets: number
  packaging: number | null
  packaging_name: string | null
  container_number?: string
  waybill?: string
  temperature?: string
  insurance?: string
  cargo_value?: string | null
  cargo_value_currency?: number | null
  attributes?: number[]
  attribute_names?: string[]
  /** Итог параметров груза (мест, кг, м³); null - строк нет. */
  boxes_summary?: BoxesSummary | null
  status: number
  status_name: string
  /** Устаревшее поле: первая погрузка и последняя выгрузка маршрута. */
  points: OrderPoint[]
  /** Полный маршрут по порядку (может отсутствовать у старых ответов/фикстур). */
  stops?: OrderStop[]
  route?: ConsignmentRoute
  /** Местонахождение груза (производное, считает сервер). */
  location_status?: import('../tracking/types').LocationStatus
  current_stop?: number | null
  created_at: string
}

export interface OrderHistoryEntry {
  id: number
  from_status: number | null
  from_status_name: string | null
  to_status: number
  to_status_name: string
  user: number | null
  note?: string
  created_at: string
}

export interface Order {
  id: number
  number: string
  client: number
  client_name: string
  client_ref: string
  order_date?: string | null
  contract_number: string
  /** Договор из реестра (необязательно): contract_number берётся из него. */
  contract: number | null
  labels?: import('../labels/types').LabelRef[]
  contact: number | null
  manager: number
  manager_name: string
  forwarder: number | null
  extra_managers: number[]
  legal_entity: number
  client_rate: string
  currency: number
  transport_condition: number | null
  delivery_days: number | null
  payment_delay_days: number | null
  payment_delay_condition: number | null
  comment: string
  status: number
  status_name: string
  /** Цвет плашки статуса (фон/текст) из справочника; пустая строка - не задан. */
  status_bg_color?: string
  status_text_color?: string
  completed_at: string | null
  route: string
  has_carrier: boolean
  /** Перевозчики рейсов заказа (без повторов). */
  carrier_names?: string[]
  /** Госномера своих машин (рейсы без перевозчика со своей техникой). */
  own_vehicles?: string[]
  revenue: string | null
  cost: string | null
  profit: string | null
  margin_pct: string | null
  /** Прибыль ещё может измениться: свой рейс не завершён (open) или отчёт водителя не принят (report). */
  preliminary?: 'open' | 'report' | null
  /** Сводка заказа (карточка, право на финансы): цены рейсов в валюте заказа, доп. расходы, неполная ли сумма рейсов. */
  trips_cost?: string | null
  extra_cost?: string | null
  trips_cost_partial?: boolean | null
  consignments: OrderConsignment[]
  history?: OrderHistoryEntry[]
  created_by: number | null
  created_at: string
  updated_at: string
}

export interface OrderListFilters {
  q: string
  status: number[]
  client: number | null
  carrier: number | null
  /** Фильтр по метке (id). */
  label: number | null
  loading_from: string
  loading_to: string
  created_from: string
  created_to: string
  completed_from: string
  completed_to: string
  unassigned: boolean
  /** Менеджер заказа (id пользователя). */
  manager: number | null
}

export interface OrderListParams extends OrderListFilters {
  ordering: string
  page: number
  pageSize: number
}

export interface BoardCard {
  id: number
  number: string
  client: string
  route: string
  carriers: string[]
  own_vehicles?: string[]
  rate: string
  currency: string
  loading_at: string | null
  has_carrier: boolean
}

export interface BoardColumn {
  status: { id: number; name: string; bg_color?: string; text_color?: string }
  count: number
  orders: BoardCard[]
  has_more: boolean
}

export interface OrderLine {
  id: number
  order: number
  order_number: string
  title: string
  category: string
  template?: number | null
  category_ref?: number | null
  subcategory?: number | null
  comment?: string
  income: string
  income_qty?: string
  income_unit?: number | null
  income_price?: string | null
  income_vat?: number | null
  income_currency?: number | null
  income_rate?: string
  income_gross?: string
  expense: string
  expense_qty?: string
  expense_price?: string | null
  expense_vat?: number | null
  expense_currency?: number | null
  expense_rate?: string
  expense_gross?: string
  date: string
  /** Рейс, оплату перевозчику которого отражает строка (защита от двойного учёта). */
  trip?: number | null
  trip_number?: string | null
  is_base: boolean
  created_at: string
  updated_at: string
}

export interface OrderLinePayload {
  order: number
  title: string
  category: string
  template?: number | null
  category_ref?: number | null
  subcategory?: number | null
  comment?: string
  income: string
  income_qty?: string
  income_unit?: number | null
  income_price?: string | null
  income_vat?: number | null
  income_currency?: number | null
  income_rate?: string
  expense: string
  expense_qty?: string
  expense_price?: string | null
  expense_vat?: number | null
  expense_currency?: number | null
  expense_rate?: string
  date: string
  trip?: number | null
}

/** Шаблон услуги: подставляет категорию, единицу, НДС и валюту в новую услугу заказа. */
export interface ServiceTemplate {
  id: number
  name: string
  category: number | null
  subcategory: number | null
  unit: number | null
  vat_rate: number | null
  currency: number | null
  is_active: boolean
  created_at: string
}

export interface TripRef {
  id: number
  number: string
  carrier?: number | null
  carrier_name: string | null
  /** Цена перевозчика (сервер отдаёт рейс целиком). */
  carrier_price?: string
  currency?: number
  vehicle?: number | null
  driver?: number | null
  own_transport?: boolean
  /** Статус рейса (id справочника): для смены статуса прямо во вкладке заказа. */
  status: number
  status_name: string
  status_bg_color?: string
  status_text_color?: string
  is_consolidated: boolean
  vehicle_plate: string
  driver_name: string
  orders: { id: number; number: string }[]
}

/** Деньги заказа по строкам. У своих рейсов старого расчёта (full: false) прибыль рейса не показана. */
export interface OrderMoney {
  revenue: string
  cost: string
  costs: { kind: 'carrier' | 'expense' | 'salary'; title: string; value: string }[]
  trips: { id: number; full: boolean; income: string | null; cost: string | null; profit: string | null; orders: number; preliminary: 'open' | 'report' | null }[]
  preliminary: 'open' | 'report' | null
  no_fx: Record<string, string>
}
