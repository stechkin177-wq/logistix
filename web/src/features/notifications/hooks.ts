import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getPreferences, getUnreadCount, listNotifications, listRules, markAllNotificationsRead, markNotificationRead, savePreferences, saveRule } from './api'

const KEY = ['notifications'] as const

/** Число непрочитанных: опрос раз в минуту (без постоянного соединения). */
export const useUnreadCount = (enabled: boolean) =>
  useQuery({ queryKey: [...KEY, 'count'], queryFn: ({ signal }) => getUnreadCount(signal), enabled, refetchInterval: 60_000, refetchOnWindowFocus: true })
export const useNotifications = (enabled: boolean) =>
  useQuery({ queryKey: [...KEY, 'list'], queryFn: ({ signal }) => listNotifications(signal), enabled })
export const usePreferences = () => useQuery({ queryKey: [...KEY, 'prefs'], queryFn: ({ signal }) => getPreferences(signal) })
export const useRules = (enabled: boolean) => useQuery({ queryKey: [...KEY, 'rules'], queryFn: ({ signal }) => listRules(signal), enabled })

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: KEY })
}
export function useMarkRead() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: markNotificationRead, onSuccess: invalidate })
}
export function useMarkAllRead() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: markAllNotificationsRead, onSuccess: invalidate })
}
export function useSavePreferences() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: savePreferences, onSuccess: invalidate })
}
export function useSaveRule() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: saveRule, onSuccess: invalidate })
}
