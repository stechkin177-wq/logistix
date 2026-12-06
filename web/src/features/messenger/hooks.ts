import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useSession } from '../../shared/auth/useSession'
import {
  addMembers, createGroup, getUnread, leaveGroup, listChatUsers, listConversations, listMessages, markRead, openDirect,
  renameGroup, sendMessage,
} from './api'
import type { ChatMessage, MessagesPage } from './types'

/** Как часто опрашиваем сервер (мс): список разговоров, открытый разговор, значок в меню. */
export const POLL_LIST = 10_000
export const POLL_CHAT = 4_000
export const POLL_UNREAD = 15_000

const KEY = ['messenger'] as const
const messagesKey = (id: number, q: string) => [...KEY, 'messages', id, q] as const

/** Доступен ли мессенджер: модуль «messenger» включён у компании (и есть в тарифе) и есть право. */
export function useMessengerAccess() {
  const { hasPermission, hasModule } = useSession()
  return hasModule('messenger') && hasPermission('messenger.use')
}

export function useConversations() {
  const enabled = useMessengerAccess()
  return useQuery({ queryKey: [...KEY, 'conversations'], queryFn: ({ signal }) => listConversations(signal), enabled, refetchInterval: POLL_LIST, placeholderData: keepPreviousData })
}

export function useChatUsers(enabled = true) {
  const allowed = useMessengerAccess()
  return useQuery({ queryKey: [...KEY, 'users'], queryFn: ({ signal }) => listChatUsers(signal), enabled: enabled && allowed, staleTime: 60_000 })
}

/** Сводка непрочитанного: значок в меню и уведомления браузера. */
export function useUnread() {
  const enabled = useMessengerAccess()
  return useQuery({ queryKey: [...KEY, 'unread'], queryFn: ({ signal }) => getUnread(signal), enabled, refetchInterval: POLL_UNREAD, staleTime: 5_000 })
}

function merge(old: ChatMessage[], fresh: ChatMessage[]): ChatMessage[] {
  const seen = new Set(old.map((m) => m.id))
  return [...old, ...fresh.filter((m) => !seen.has(m.id))].sort((a, b) => a.id - b.id)
}

/**
 * Сообщения разговора. Первый запрос - последние, дальше опрос берёт только новее известного id и
 * дописывает в кэш. Поиск (q) - отдельный запрос без опроса.
 */
export function useMessages(id: number, q: string) {
  const qc = useQueryClient()
  const enabled = useMessengerAccess()
  const key = messagesKey(id, q)
  return useQuery({
    queryKey: key,
    enabled,
    refetchInterval: q ? false : POLL_CHAT,
    queryFn: async ({ signal }): Promise<MessagesPage> => {
      const prev = qc.getQueryData<MessagesPage>(key)
      const last = prev?.results.at(-1)
      if (!q && prev && last) {
        const fresh = await listMessages(id, { after: last.id }, signal)
        return fresh.results.length === 0 ? prev : { ...prev, results: merge(prev.results, fresh.results) }
      }
      return listMessages(id, { q }, signal)
    },
  })
}

export function useLoadOlder(id: number, q: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const key = messagesKey(id, q)
      const prev = qc.getQueryData<MessagesPage>(key)
      const first = prev?.results[0]
      if (!prev || !first) return
      const older = await listMessages(id, { before: first.id, q })
      qc.setQueryData<MessagesPage>(key, { ...prev, results: merge(prev.results, older.results), has_more: older.has_more })
    },
  })
}

function refreshLists(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: [...KEY, 'conversations'] }),
    qc.invalidateQueries({ queryKey: [...KEY, 'unread'] }),
  ])
}

export function useSendMessage(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (text: string) => sendMessage(id, text),
    onSuccess: async (message) => {
      qc.setQueryData<MessagesPage>(messagesKey(id, ''), (prev) => (prev ? { ...prev, results: merge(prev.results, [message]) } : prev))
      await refreshLists(qc)
    },
  })
}

/** Отметить разговор прочитанным (при открытии и когда в открытом приходят новые сообщения). */
export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: markRead, onSuccess: () => refreshLists(qc) })
}

export function useOpenDirect() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: openDirect, onSuccess: () => refreshLists(qc) })
}
export function useCreateGroup() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: ({ title, users }: { title: string; users: number[] }) => createGroup(title, users), onSuccess: () => refreshLists(qc) })
}
export function useRenameGroup(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (title: string) => renameGroup(id, title), onSuccess: () => refreshLists(qc) })
}
export function useAddMembers(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (users: number[]) => addMembers(id, users), onSuccess: () => refreshLists(qc) })
}
export function useLeaveGroup(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => leaveGroup(id), onSuccess: () => refreshLists(qc) })
}
