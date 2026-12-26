import type { Activity } from '../company/activity'
import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { AdminPlan, Catalog, ChangePreview, EcpRole, HistoryRow, PlatformCompany, PlatformCompanyCard, PlatformDashboard, SubscriptionInfo } from './types'

export const listPlans = (signal?: AbortSignal) => api.get<AdminPlan[]>('/platform/plans/', undefined, { signal })
export const getCatalog = (signal?: AbortSignal) => api.get<Catalog>('/platform/catalog/', undefined, { signal })
export const createPlan = (body: Record<string, unknown>) => api.post<AdminPlan>('/platform/plans/', body)
export const updatePlan = (code: string, body: Record<string, unknown>) => api.patch<AdminPlan>(`/platform/plans/${code}/`, body)
export const deletePlan = (code: string) => api.delete(`/platform/plans/${code}/`)
export const planAction = (code: string, action: 'publish' | 'unpublish' | 'archive' | 'restore' | 'set-default') =>
  api.post<AdminPlan>(`/platform/plans/${code}/${action}/`, {})
export const reorderPlans = (codes: string[]) => api.post<AdminPlan[]>('/platform/plans/reorder/', { codes })

export const listCompanies = (q: string, plan: string, state: string, activity: string, page: number, pageSize: number, signal?: AbortSignal) =>
  api.get<Paginated<PlatformCompany>>('/platform/companies/', { q, plan, state: state === 'pending' ? '' : state, review: state === 'pending' ? 'pending' : '', activity, page, page_size: pageSize }, { signal })
export const getCompanyCard = (id: number, signal?: AbortSignal) => api.get<PlatformCompanyCard>(`/platform/companies/${String(id)}/`, undefined, { signal })
export const deleteCompany = (id: number) => api.delete(`/platform/companies/${String(id)}/`)
export const deleteContact = (id: number) => api.delete(`/platform/contacts/${String(id)}/`)
export const patchCompany = (id: number, body: { activity?: Activity; review?: 'approved' | 'rejected' }) => api.patch<PlatformCompanyCard>(`/platform/companies/${String(id)}/`, body)
export const getSubscription = (company: number, signal?: AbortSignal) =>
  api.get<SubscriptionInfo>(`/platform/subscriptions/${String(company)}/`, undefined, { signal })
export const previewChange = (company: number, plan: string, signal?: AbortSignal) =>
  api.get<ChangePreview>(`/platform/subscriptions/${String(company)}/change-plan/preview/`, { plan }, { signal })
export const changePlan = (company: number, plan: string, period: 'keep' | 'restart', paid = false) =>
  api.post<SubscriptionInfo>(`/platform/subscriptions/${String(company)}/change-plan/`, { plan, period, paid })
export const renew = (company: number, periods: number, paid = false) =>
  api.post<SubscriptionInfo>(`/platform/subscriptions/${String(company)}/renew/`, { periods, paid })
export const setBlocked = (company: number, blocked: boolean, reason: string) =>
  api.post<SubscriptionInfo>(`/platform/subscriptions/${String(company)}/${blocked ? 'block' : 'unblock'}/`, { reason })
export const markPaid = (company: number, period: number, paid: boolean) =>
  api.post<SubscriptionInfo>(`/platform/subscriptions/${String(company)}/periods/${String(period)}/paid/`, { paid })

export const listHistory = (kind: string, q: string, page: number, pageSize: number, signal?: AbortSignal) =>
  api.get<Paginated<HistoryRow>>('/platform/history/', { kind, q, page, page_size: pageSize }, { signal })

export const getDashboard = (range: { date_from: string; date_to: string } | null, signal?: AbortSignal) =>
  api.get<PlatformDashboard>('/platform/dashboard/', range ?? undefined, { signal })

export interface TelegramBotState { configured: boolean; bot_username: string; webhook_ok: boolean; last_error: string }
export const getTelegramBot = (signal?: AbortSignal) => api.get<TelegramBotState>('/platform/telegram/', undefined, { signal })
export const connectTelegramBot = (token: string) => api.put<TelegramBotState>('/platform/telegram/', { token })
export const disconnectTelegramBot = () => api.delete<TelegramBotState>('/platform/telegram/')

export interface SignupSettings { enabled: boolean; plan_code: string; company_enabled: boolean; company_approval: boolean; company_plan_code: string; activities: Activity[]; per_ip_per_day: number; per_day_total: number; terms_text: string; egov_enabled?: boolean; plan_found: boolean; driver_cabinet?: boolean; plans: { code: string; name: string }[] }
export const getSignupSettings = (signal?: AbortSignal) => api.get<SignupSettings>('/platform/signup/', undefined, { signal })
export const saveSignupSettings = (body: Partial<Pick<SignupSettings, 'enabled' | 'plan_code' | 'company_enabled' | 'company_approval' | 'egov_enabled' | 'company_plan_code' | 'terms_text' | 'per_ip_per_day' | 'per_day_total'>>) => api.patch<SignupSettings>('/platform/signup/', body)

export interface BoardSettings { enabled: boolean; ttl_hours: number; contact_views_per_day: number; max_active_per_company: number; active_count: number }
export const getBoardSettings = (signal?: AbortSignal) => api.get<BoardSettings>('/platform/board/', undefined, { signal })
export const saveBoardSettings = (body: Partial<Omit<BoardSettings, 'active_count'>>) => api.patch<BoardSettings>('/platform/board/', body)

export interface BoardCity { id: number; name: string; region: string; lat: number; lon: number }
export type BoardCityBody = Omit<BoardCity, 'id'>
export const listBoardCities = (q: string, signal?: AbortSignal) => api.get<{ total: number; results: BoardCity[] }>('/platform/board/cities/', q ? { q } : undefined, { signal })
export const createBoardCity = (body: BoardCityBody) => api.post<BoardCity>('/platform/board/cities/', body)
export const deleteBoardCity = (id: number) => api.delete(`/platform/board/cities/${String(id)}/`)

/** Вход через WhatsApp: секрет приложения Meta пишется, но не читается. */
export interface WhatsAppState { configured: boolean; phone: string; webhook_ok: boolean; webhook_url: string; verify_token: string }
export const getWhatsApp = (signal?: AbortSignal) => api.get<WhatsAppState>('/platform/whatsapp/', undefined, { signal })
export const saveWhatsApp = (body: { phone: string; app_secret: string }) => api.put<WhatsAppState>('/platform/whatsapp/', body)
export const disconnectWhatsApp = () => api.delete<WhatsAppState>('/platform/whatsapp/')

/** База номеров: кто зарегистрировался сам и чем подтвердил номер. */
export interface SignupContact { id: number; full_name: string; phone: string; company_id?: number | null; company: string; bin: string; activity: Activity | null; review: 'pending' | 'approved' | 'rejected' | null; verified_via: '' | 'telegram' | 'whatsapp' | 'manual'; verified_at: string | null; marketing: boolean; person?: boolean; ecp?: EcpRole; has_colleagues?: boolean; created_at: string }
