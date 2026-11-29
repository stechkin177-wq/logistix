import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { AppNotification, NotificationPreferences, NotificationRule } from './types'

export const listNotifications = (signal?: AbortSignal) => api.get<Paginated<AppNotification>>('/notifications/', { page_size: 30 }, { signal })
export const getUnreadCount = (signal?: AbortSignal) => api.get<{ count: number }>('/notifications/unread-count/', undefined, { signal })
export const markNotificationRead = (id: number) => api.post<{ updated: number }>(`/notifications/${String(id)}/read/`)
export const markAllNotificationsRead = () => api.post<{ updated: number }>('/notifications/read-all/')
export const getPreferences = (signal?: AbortSignal) => api.get<NotificationPreferences>('/notifications/preferences/', undefined, { signal })
export const savePreferences = (body: NotificationPreferences) => api.put<NotificationPreferences>('/notifications/preferences/', body)
export const listRules = (signal?: AbortSignal) => api.get<{ results: NotificationRule[] }>('/notifications/rules/', undefined, { signal })
export const saveRule = (body: Partial<NotificationRule> & { event: string }) => api.patch<{ results: NotificationRule[] }>('/notifications/rules/', body)

export interface TelegramState { available: boolean; bot_username: string; linked: boolean; linked_at: string | null }
export interface TelegramLinkCode { code: string; expires_at: string; bot_username: string; link: string }
export const getTelegram = (signal?: AbortSignal) => api.get<TelegramState>('/notifications/telegram/', undefined, { signal })
export const createTelegramLink = () => api.post<TelegramLinkCode>('/notifications/telegram/')
export const unlinkTelegram = () => api.delete<TelegramState>('/notifications/telegram/')
