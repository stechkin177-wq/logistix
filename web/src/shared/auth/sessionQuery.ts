import { api } from '../api/client'
import { ApiError } from '../api/errors'
import { savedDriverSession, saveDriverSession } from './driver'
import type { PlatformSession, Session } from '../api/types'

export const SESSION_KEY = ['session'] as const

export const sessionQuery = {
  queryKey: SESSION_KEY,
  networkMode: 'offlineFirst',
  queryFn: async () => {
    try {
      const session = await api.get<Session>('/session/')
      saveDriverSession(session)
      return session
    } catch (error) {
      const saved = error instanceof ApiError && error.status === 0 ? savedDriverSession() : null
      if (saved) return saved // связи нет: водитель работает по последней сессии
      throw error
    }
  },
  staleTime: 60_000,
} as const

export const PLATFORM_SESSION_KEY = ['platform-session'] as const

export const platformSessionQuery = {
  queryKey: PLATFORM_SESSION_KEY,
  queryFn: () => api.get<PlatformSession>('/platform/session/'),
  staleTime: 60_000,
} as const
