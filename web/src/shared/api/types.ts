export type Module = 'logistics' | 'forwarding' | 'fleet' | 'drivers'
export type SubscriptionState = 'trial' | 'active' | 'grace' | 'readonly' | 'blocked'
export type Theme = 'light' | 'dark' | 'system'

export type PlatformRole = 'owner' | 'admin'

export interface PlatformSession {
  context: 'platform'
  user: { id: number; email: string | null; phone: string | null; full_name: string; platform_role: PlatformRole }
  permissions: string[]
  companies: { id: number; name: string }[]
}

export interface Session {
  user: { id: number; email: string | null; phone: string | null; full_name: string; platform_role: PlatformRole | ''; platform_totp?: boolean; has_password?: boolean }
  company: { id: number; name: string; timezone: string; language: string; activity?: import('../../features/company/activity').Activity }
  companies: { id: number; name: string }[]
  role: { id: number; name: string } | null
  /** Карточка сотрудника: должность, рабочий телефон, юрлицо по умолчанию, видимость заказов. */
  profile?: { full_name: string; email: string | null; phone: string | null; role_name: string | null; position_name: string | null; contact_phone: string; orders_scope: 'all' | 'departments'; default_legal_entity: number | null }
  /** Личные настройки интерфейса: порядок меню и ширина колонок (на сервере, не в браузере). */
  interface?: { nav: import('../../layout/navPrefs').NavPrefs; table_widths: Record<string, Record<string, number>>; table_hidden?: Record<string, string[]>; dashboard?: import('../../features/dashboard/board').StoredBoard }
  modules: string[]
  /** Функции тарифа, доступные компании: {код: true | уровень}. */
  features?: Record<string, boolean | string>
  permissions: string[]
  branding: Branding
  subscription: {
    status: SubscriptionState
    plan_code: string
    days_left: number | null
    grace_days_left: number | null
    is_free_period: boolean
  }
}

/** Пароль верен, но для платформенного аккаунта нужен второй шаг (TOTP): токенов ещё нет. */
export interface TotpChallenge {
  totp_required: boolean
  totp_setup_required: boolean
  challenge: string
}

export interface LoginResponse {
  access: string
  refresh: string
  companies: { id: number; name: string }[]
  context: 'company' | 'platform'
  platform_role?: PlatformRole
}

export interface Branding {
  app_name: string
  logo_url: string | null
  background_url?: string | null
  primary_color: string
  theme: Theme
}

/** Записи, не вошедшие в итог в базовой валюте: суммы в исходной валюте, без пересчёта задним числом. */
export interface ExcludedPart {
  count: number
  by_currency: Record<string, { income: string; expense: string }>
}

export interface ExcludedBase {
  /** Общий итог неполный: часть записей в него не включена. */
  is_partial: boolean
  count: number
  orders: number
  /** Снимок курса сделан в прежней базовой валюте. */
  prior_base: ExcludedPart
  /** Курса нет (legacy_missing или плановый доход без снимка). */
  no_rate: ExcludedPart
}

export interface DashboardSummary {
  month: string
  /** Период прибыли, включительно (null без finance.view). */
  profit_from?: string | null
  profit_to?: string | null
  active_orders: number
  completed_orders: number
  clients: number
  carriers: number
  unassigned_orders: number
  orders_by_status: { status_id: number; status: string; code: string; is_final: boolean; count: number }[]
  /** Динамика: заведено за последние 30 дней (с даты trend_since). */
  trend_since: string
  new_clients: number
  new_carriers: number
  /** Топ перевозчиков за 30 дней; amount - null без finance.view (тогда ранжирование по числу рейсов). Нет в ответе без модуля forwarding. */
  top_carriers?: { carrier_id: number; name: string; trips: number; amount: string | null }[]
  top_carriers_currency?: string | null
  month_profit: string | null
  month_margin_pct: string | null
  /** Базовая валюта прибыли (null без права finance.view). */
  currency: string | null
  /** Заказов месяца в другой валюте: в прибыль не входят (null без finance.view). */
  excluded_orders: number | null
  /** Новая финансовая модель: что исключено из прибыли месяца (null - нечего исключать / прежний учёт). */
  excluded?: ExcludedBase | null
  is_partial?: boolean
}

export interface HandbookValue {
  id: number
  handbook: string
  name: string
  code: string
  order: number
  is_initial: boolean
  is_final: boolean
  is_active: boolean
  /** Цвет фона/текста значения (#RRGGBB), пусто - по умолчанию. */
  bg_color?: string
  text_color?: string
  /** Системное значение: код защищён сервером (нельзя менять код, удалять, деактивировать, менять «конечное»). */
  is_system: boolean
  /** Сколько записей (заказов, счетов, контрагентов...) используют значение; приходит только в карточке справочника. */
  usage_count?: number
}

export interface HandbookDetail {
  code: string
  name: string
  group: string
  values: HandbookValue[]
}
