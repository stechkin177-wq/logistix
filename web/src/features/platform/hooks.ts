import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  changePlan, connectTelegramBot, disconnectWhatsApp, getWhatsApp, saveWhatsApp, createPlan, getSignupSettings, saveSignupSettings, getBoardSettings, saveBoardSettings, listBoardCities, createBoardCity, deleteBoardCity, deletePlan, disconnectTelegramBot, getTelegramBot, getCatalog, getDashboard, getCompanyCard, deleteCompany, deleteContact, patchCompany, getSubscription, listCompanies, listHistory, listPlans,
  markPaid, planAction, previewChange, setBlocked, renew, reorderPlans, updatePlan,
} from './api'
import type { ToastMeta } from '../../shared/ui/mutationToast'

export const useDashboard = (range: { date_from: string; date_to: string } | null) =>
  useQuery({ queryKey: ['platform', 'dashboard', range], queryFn: ({ signal }) => getDashboard(range, signal), staleTime: 30_000, placeholderData: keepPreviousData })
export const usePlans = () => useQuery({ queryKey: ['platform', 'plans'], queryFn: ({ signal }) => listPlans(signal) })
export const useCatalog = () => useQuery({ queryKey: ['platform', 'catalog'], queryFn: ({ signal }) => getCatalog(signal), staleTime: 5 * 60_000 })
export const useCompanies = (q: string, plan: string, state: string, activity: string, page: number, pageSize: number) =>
  useQuery({ queryKey: ['platform', 'companies', q, plan, state, activity, page, pageSize], queryFn: ({ signal }) => listCompanies(q, plan, state, activity, page, pageSize, signal), placeholderData: keepPreviousData })
/** Сколько заявок ждёт решения (значок в меню платформы). */
export const usePendingCount = () => useCompanies('', '', 'pending', '', 1, 1).data?.count ?? 0
export const useCompanyCard = (id: number) => useQuery({ queryKey: ['platform', 'company', id], queryFn: ({ signal }) => getCompanyCard(id, signal) })
export function usePatchCompany(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    meta: { toast: (_d, v: Parameters<typeof patchCompany>[1]) => (v.review ? `toasts.platform.review.${v.review}` : 'toasts.platform.activityChanged') },
    mutationFn: (body: Parameters<typeof patchCompany>[1]) => patchCompany(id, body),
    onSuccess: invalidate,
  })
}
export function useDeleteCompany() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.companyDeleted' }, mutationFn: deleteCompany, onSuccess: invalidate })
}
export function useDeleteContact() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.contactDeleted' }, mutationFn: deleteContact, onSuccess: invalidate })
}
export const useSubscription = (company: number) =>
  useQuery({ queryKey: ['platform', 'subscription', company], queryFn: ({ signal }) => getSubscription(company, signal) })
export const useHistory = (kind: string, q: string, page: number, pageSize: number) =>
  useQuery({ queryKey: ['platform', 'history', kind, q, page, pageSize], queryFn: ({ signal }) => listHistory(kind, q, page, pageSize, signal), placeholderData: keepPreviousData })
export const usePreview = (company: number, plan: string) =>
  useQuery({ queryKey: ['platform', 'preview', company, plan], queryFn: ({ signal }) => previewChange(company, plan, signal), enabled: plan !== '' })

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['platform'] })
}

export function useSavePlan() {
  const invalidate = useInvalidate()
  return useMutation({
    meta: { toast: (_d, v: { create: boolean }) => (v.create ? 'toasts.platform.planCreated' : 'toasts.platform.planSaved') },
    mutationFn: ({ code, body, create }: { code: string; body: Record<string, unknown>; create: boolean }) =>
      create ? createPlan({ code, ...body }) : updatePlan(code, body),
    onSuccess: invalidate,
  })
}
export function usePlanAction() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: (_d, v: { action: string }) => `toasts.platform.plan.${v.action}` }, mutationFn: ({ code, action }: { code: string; action: Parameters<typeof planAction>[1] }) => planAction(code, action), onSuccess: invalidate })
}
export function useDeletePlan() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.planDeleted' }, mutationFn: (code: string) => deletePlan(code), onSuccess: invalidate })
}
export function useReorder() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.planOrder' }, mutationFn: (codes: string[]) => reorderPlans(codes), onSuccess: invalidate })
}
export function useChangePlan(company: number) {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.planChanged' }, mutationFn: ({ plan, period, paid }: { plan: string; period: 'keep' | 'restart'; paid?: boolean }) => changePlan(company, plan, period, paid), onSuccess: invalidate })
}
export function useRenew(company: number) {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.platform.renewed' }, mutationFn: ({ periods, paid }: { periods: number; paid: boolean }) => renew(company, periods, paid), onSuccess: invalidate })
}
export function useSetBlocked(company: number) {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: (_d, v: { blocked: boolean }) => (v.blocked ? 'toasts.platform.blocked' : 'toasts.platform.unblocked') }, mutationFn: ({ blocked, reason }: { blocked: boolean; reason: string }) => setBlocked(company, blocked, reason), onSuccess: invalidate })
}
export function useMarkPaid(company: number) {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: (_d, v: { paid: boolean }) => (v.paid ? 'toasts.platform.paid' : 'toasts.platform.unpaid') }, mutationFn: ({ period, paid }: { period: number; paid: boolean }) => markPaid(company, period, paid), onSuccess: invalidate })
}

export const useTelegramBot = () => useQuery({ queryKey: ['platform', 'telegram'], queryFn: ({ signal }) => getTelegramBot(signal) })
export function useConnectTelegramBot() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.botConnected' }, mutationFn: connectTelegramBot, onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'telegram'] }) })
}
export function useDisconnectTelegramBot() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.botDisconnected' }, mutationFn: disconnectTelegramBot, onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'telegram'] }) })
}

export const useWhatsApp = () => useQuery({ queryKey: ['platform', 'whatsapp'], queryFn: ({ signal }) => getWhatsApp(signal) })
export function useSaveWhatsApp() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.whatsappSaved' }, mutationFn: saveWhatsApp, onSuccess: (data) => { qc.setQueryData(['platform', 'whatsapp'], data) } })
}
export function useDisconnectWhatsApp() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.whatsappOff' }, mutationFn: disconnectWhatsApp, onSuccess: (data) => { qc.setQueryData(['platform', 'whatsapp'], data) } })
}

export const useSignupSettings = () => useQuery({ queryKey: ['platform', 'signup'], queryFn: ({ signal }) => getSignupSettings(signal) })
export function useSaveSignupSettings() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.signupSaved' }, mutationFn: saveSignupSettings, onSuccess: (data) => { qc.setQueryData(['platform', 'signup'], data) } })
}

export const useBoardSettings = () => useQuery({ queryKey: ['platform', 'board'], queryFn: ({ signal }) => getBoardSettings(signal) })
export function useSaveBoardSettings() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.platform.boardSaved' }, mutationFn: saveBoardSettings, onSuccess: (data) => { qc.setQueryData(['platform', 'board'], data) } })
}

export const useBoardCities = (q: string) => useQuery({ queryKey: ['platform', 'board', 'cities', q], queryFn: ({ signal }) => listBoardCities(q, signal), placeholderData: keepPreviousData })
function useCityMutation<T>(fn: (v: T) => Promise<unknown>, toast?: ToastMeta) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, meta: { toast }, onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'board', 'cities'] }) })
}
export const useCreateBoardCity = () => useCityMutation(createBoardCity, 'toasts.platform.cityAdded')
export const useDeleteBoardCity = () => useCityMutation(deleteBoardCity, 'toasts.platform.cityDeleted')
