import type { Activity } from '../company/activity'
export type PlanStatus = 'draft' | 'active' | 'archived'
export type BillingType = 'monthly' | 'yearly' | 'lifetime'

export interface AdminPlan {
  code: string
  name: string
  description: string
  billing_type: BillingType
  price: string
  currency: string
  sort_order: number
  status: PlanStatus
  is_default: boolean
  limits: Record<string, number | null>
  modules: string[]
  features: Record<string, boolean | string>
  archived_at: string | null
  free_period_days: number
  limit_warn_percent: number
  grace_days?: number
  readonly_days?: number
  subscriptions_count: number
}

export interface CatalogModule { code: string; name: string; description: string; requires: string[]; status: string }
export interface CatalogFeature { code: string; module: string; kind: 'bool' | 'level'; name: string; description: string; levels?: string[]; /** false - функция в тарифе есть, но кодом пока не проверяется */ active?: boolean }
export interface CatalogLimit { code: string; name: string; unit: string; scope: 'total' | 'month'; enforced: boolean }
export interface Catalog { modules: CatalogModule[]; features: CatalogFeature[]; limits: CatalogLimit[] }

export interface PlatformCompany {
  id: number
  name: string
  bin: string
  plan: string
  plan_name: string
  status: string
  is_free_period: boolean
  ends_at: string | null
  activity?: Activity
  /** Заявка с сайта: ждёт решения, подтверждена или отклонена. */
  review?: Review
}

export type Review = 'pending' | 'approved' | 'rejected'
export interface PlatformCompanyCard { id: number; name: string; bin: string; activity: Activity; review: Review; created_at: string; owner_name: string; owner_phone: string; ecp?: EcpRole }
/** Чей ключ ЭЦП подтвердил компанию при регистрации; пусто - без ЭЦП. */
export type EcpRole = '' | 'head' | 'signer' | 'employee' | 'person'

export interface PeriodRow { id?: number; paid_at?: string | null; plan: string; reason: string; starts_at: string; ends_at: string | null; price: string; currency: string; is_free?: boolean }

export interface SubscriptionInfo {
  company: number
  plan: string
  status: string
  /** Ручная отметка: blocked - закрыта платформой, а не по сроку. */
  status_manual?: string
  is_free_period: boolean
  starts_at: string
  ends_at: string | null
  current_period: PeriodRow | null
  periods: PeriodRow[]
}

export interface ChangePreview {
  from_plan: string
  to_plan: string
  price: { current_period: string | null; new: string; currency: string }
  lost_modules: string[]
  gained_modules: string[]
  lost_features: string[]
  gained_features: string[]
  /** Дней текущего срока, которые пропадут при новом периоде. */
  days_lost?: number
  needs_restart?: boolean
  limits_exceeded: { code: string; name: string; usage: number | null; old_limit: number | null; new_limit: number | null }[]
  limits_tightened: { code: string; name: string; usage: number | null; old_limit: number | null; new_limit: number | null }[]
}

export interface HistoryRow {
  id: number
  kind: 'plan' | 'subscription' | 'auth' | 'company' | 'settings'
  key: string
  action: string
  changes: Record<string, unknown>
  actor: string
  created_at: string
}

export interface DashboardCompanyRow { id: number; name: string; plan_name: string; status: string; ends_at: string | null }
export interface PlatformDashboard {
  generated_at: string
  period: { from: string; to: string; granularity: 'day' | 'month' }
  companies: { total: number; with_bin: number; new_period: number }
  subscriptions: {
    total: number
    by_status: Record<'trial' | 'active' | 'grace' | 'readonly' | 'blocked', number>
    free_period: number
    expiring: DashboardCompanyRow[]
    expiring_count: number
    problem: DashboardCompanyRow[]
    problem_count: number
  }
  revenue: { currency: string; mrr: string; period: string; by_bucket: { bucket: string; revenue: string; new: number }[]; /** не тенге: отдельно */ other?: { currency: string; mrr: string; period: string }[] }
  plans: { code: string; name: string; status: PlanStatus; subscriptions: number; price: string; currency: string; billing_type: BillingType }[]
  users: { total: number; platform: number; memberships: number; per_company_avg: number }
  activity: {
    logins_7d: number
    changes_7d: number
    recent: { id: number; kind: HistoryRow['kind']; key: string; action: string; actor: string; created_at: string }[]
  }
}
