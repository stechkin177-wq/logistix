import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createTelegramLink, getPreferences, getTelegram, unlinkTelegram, getUnreadCount, listNotifications, listRules, markAllNotificationsRead, markNotificationRead, savePreferences, saveRule } from './api'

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
  return useMutation({ meta: { toast: 'toasts.notifications.preferencesSaved' }, mutationFn: savePreferences, onSuccess: invalidate })
}
export function useSaveRule() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.notifications.ruleSaved' }, mutationFn: saveRule, onSuccess: invalidate })
}

/** Состояние привязки; пока ждём привязку по коду (pending), опрашиваем каждые 3 секунды. */
export const useTelegram = (pending: boolean) =>
  useQuery({ queryKey: [...KEY, 'telegram'], queryFn: ({ signal }) => getTelegram(signal), refetchInterval: pending ? 3000 : false })
export const useCreateTelegramLink = () => useMutation({ meta: { toast: 'toasts.notifications.telegramLink' }, mutationFn: createTelegramLink })
export function useUnlinkTelegram() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.notifications.telegramUnlinked' }, mutationFn: unlinkTelegram, onSuccess: invalidate })
}
