import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { pushToast } from '../../shared/ui/toast'
import {
  addMembers, createGroup, editMessage, forwardMessage, getPinned, getThread, getUnread, leaveGroup, listChatUsers, listConversations,
  listMessages, markRead, openDirect, pinMessage, reactToMessage, removeMember, removeMessage, searchMessages, sendMessage, setFlags, updateGroup,
} from './api'
import type { ChatMessage, Conversation, ConversationFlags, MessagesPage, SendPayload, ThreadPage } from './types'

/** Как часто опрашиваем сервер (мс): список разговоров, открытый разговор, значок в меню. */
export const POLL_LIST = 8_000
export const POLL_CHAT = 3_000
export const POLL_UNREAD = 15_000
export const POLL_PINNED = 8_000
/** Сколько изменений за один опрос считаем «слишком много»: тогда грузим чат заново (как на сервере). */
const SINCE_LIMIT = 100

const KEY = ['messenger'] as const
export const messagesKey = (id: number, q: string, anchor: number) => [...KEY, 'messages', id, q, anchor] as const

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

/** Слить изменившиеся сообщения в список: новые добавить, известные заменить; порядок - по id. */
export function upsert(old: ChatMessage[], fresh: ChatMessage[]): ChatMessage[] {
  const byId = new Map(old.map((m) => [m.id, m]))
  for (const m of fresh) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

const latestChange = (rows: ChatMessage[]) => rows.reduce((max, m) => (m.updated_at > max ? m.updated_at : max), '')

/**
 * Сообщения основного чата. Первый запрос - последние (или окно вокруг anchor); дальше опрос берёт
 * только изменившееся с последнего известного момента (новое, правки, удаления, реакции).
 * Поиск (q) - отдельный запрос без опроса. Пока открыто окно «вокруг» старого сообщения
 * (has_newer), опроса нет: между окном и новым была бы дыра.
 */
export function useMessages(id: number, q: string, anchor: number) {
  const qc = useQueryClient()
  const enabled = useMessengerAccess()
  const key = messagesKey(id, q, anchor)
  return useQuery<MessagesPage>({
    queryKey: key,
    enabled,
    refetchInterval: (query) => (q || query.state.data?.has_newer ? false : POLL_CHAT),
    queryFn: async ({ signal }): Promise<MessagesPage> => {
      const prev = qc.getQueryData<MessagesPage>(key)
      if (q) return listMessages(id, { q }, signal)
      if (prev && prev.has_newer) return prev
      if (prev && prev.results.length > 0) {
        const fresh = await listMessages(id, { since: prev.synced_at ?? latestChange(prev.results) }, signal)
        if (fresh.results.length >= SINCE_LIMIT) return listMessages(id, {}, signal)
        // пока шёл запрос, кэш мог измениться (своё сообщение, старые страницы): дополняем текущий
        const now = qc.getQueryData<MessagesPage>(key) ?? prev
        const synced_at = fresh.synced_at ?? now.synced_at
        return fresh.results.length === 0 ? { ...now, synced_at } : { ...now, synced_at, results: upsert(now.results, fresh.results) }
      }
      return listMessages(id, anchor ? { around: anchor } : {}, signal)
    },
  })
}

export function useLoadOlder(id: number, q: string, anchor: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const key = messagesKey(id, q, anchor)
      const prev = qc.getQueryData<MessagesPage>(key)
      const first = prev?.results[0]
      if (!prev || !first) return
      const older = await listMessages(id, { before: first.id, q })
      qc.setQueryData<MessagesPage>(key, (now) => now && { ...now, results: upsert(older.results, now.results), has_more: older.has_more })
    },
  })
}

function refreshLists(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: [...KEY, 'conversations'] }),
    qc.invalidateQueries({ queryKey: [...KEY, 'unread'] }),
  ])
}

/** Положить сообщение, пришедшее в ответ на действие, во все открытые кэши разговора. */
function patchMessage(qc: QueryClient, conversation: number, message: ChatMessage, insert = false) {
  qc.setQueriesData<MessagesPage>({ queryKey: [...KEY, 'messages', conversation] }, (prev) => {
    if (!prev) return prev
    const known = prev.results.some((m) => m.id === message.id)
    if (!known && !(insert && message.thread_root === null)) return prev
    return { ...prev, results: upsert(prev.results, [message]) }
  })
  qc.setQueriesData<ThreadPage>({ queryKey: [...KEY, 'thread', conversation] }, (prev) => {
    if (!prev) return prev
    if (prev.root.id === message.id) return { ...prev, root: message }
    if (message.thread_root === prev.root.id) return { ...prev, results: upsert(prev.results, [message]) }
    return prev
  })
  void qc.invalidateQueries({ queryKey: [...KEY, 'pinned', conversation] })
}

/** Общий вид ошибки действия: короткий тост (в чате не остаётся «зависшего» состояния). */
function useFail() {
  const { t } = useTranslation()
  return (error: unknown) => { pushToast('error', errorMessage(error, t)) }
}

export function useSendMessage(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: SendPayload) => sendMessage(id, payload),
    onSuccess: async (message) => {
      patchMessage(qc, id, message, true)
      if (message.thread_root !== null) void qc.invalidateQueries({ queryKey: [...KEY, 'thread', id] })
      await refreshLists(qc)
    },
  })
}

export function useEditMessage(id: number) {
  const qc = useQueryClient()
  const fail = useFail()
  return useMutation({
    mutationFn: ({ messageId, text, mentionIds }: { messageId: number; text: string; mentionIds: number[] }) => editMessage(id, messageId, text, mentionIds),
    onSuccess: (message) => { patchMessage(qc, id, message) },
    onError: fail,
  })
}

export function useRemoveMessage(id: number) {
  const qc = useQueryClient()
  const fail = useFail()
  return useMutation({
    mutationFn: (messageId: number) => removeMessage(id, messageId),
    onSuccess: async (message) => { patchMessage(qc, id, message); await refreshLists(qc) },
    onError: fail,
  })
}

export function useReact(id: number) {
  const qc = useQueryClient()
  const fail = useFail()
  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: number; emoji: string }) => reactToMessage(id, messageId, emoji),
    onSuccess: (message) => { patchMessage(qc, id, message) },
    onError: fail,
  })
}

export function usePin(id: number) {
  const qc = useQueryClient()
  const fail = useFail()
  return useMutation({
    mutationFn: (messageId: number) => pinMessage(id, messageId),
    onSuccess: (message) => { patchMessage(qc, id, message) },
    onError: fail,
  })
}

export function useForward(id: number) {
  const fail = useFail()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ messageId, targets }: { messageId: number; targets: number[] }) => forwardMessage(id, messageId, targets),
    onSuccess: () => refreshLists(qc),
    onError: fail,
  })
}

export function usePinned(id: number) {
  const enabled = useMessengerAccess()
  return useQuery({ queryKey: [...KEY, 'pinned', id], queryFn: ({ signal }) => getPinned(id, signal), enabled, refetchInterval: POLL_PINNED })
}

/** Ветка под сообщением: корень и ответы; открытие отмечает её прочитанной на сервере. */
export function useThread(id: number, root: number | null) {
  const enabled = useMessengerAccess()
  return useQuery({
    queryKey: [...KEY, 'thread', id, root],
    queryFn: ({ signal }) => getThread(id, root ?? 0, signal),
    enabled: enabled && root !== null,
    refetchInterval: POLL_CHAT,
  })
}

/** Отметить разговор прочитанным (при открытии и когда в открытом приходят новые сообщения). */
export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: markRead, onSuccess: () => refreshLists(qc) })
}

/** Поиск сообщений по всем разговорам (conversation - только в одном); от двух букв. */
export function useMessageSearch(q: string, conversation?: number) {
  const enabled = useMessengerAccess()
  const query = q.trim()
  return useQuery({
    queryKey: [...KEY, 'search', query, conversation ?? 0],
    queryFn: ({ signal }) => searchMessages(query, conversation, signal),
    enabled: enabled && query.length >= 2,
    staleTime: 10_000,
  })
}

export function useOpenDirect() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: openDirect, onSuccess: () => refreshLists(qc) })
}
export function useCreateGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ title, users, icon }: { title: string; users: number[]; icon?: string }) => createGroup(title, users, icon),
    onSuccess: () => refreshLists(qc),
  })
}
export function useUpdateGroup(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: ({ title, icon }: { title: string; icon: string }) => updateGroup(id, title, icon), onSuccess: () => refreshLists(qc) })
}
export function useAddMembers(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (users: number[]) => addMembers(id, users), onSuccess: () => refreshLists(qc) })
}
export function useRemoveMember(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (user: number) => removeMember(id, user), onSuccess: () => refreshLists(qc) })
}
/** Звёздочка и архив: в списке видно сразу, не дожидаясь ответа сервера. */
export function useSetFlags() {
  const qc = useQueryClient()
  const fail = useFail()
  const key = [...KEY, 'conversations']
  return useMutation({
    mutationFn: ({ id, ...flags }: ConversationFlags & { id: number }) => setFlags(id, flags),
    onMutate: async ({ id, ...flags }) => {
      await qc.cancelQueries({ queryKey: key })
      qc.setQueryData<Conversation[]>(key, (old) => old?.map((c) => (c.id === id ? { ...c, ...flags } : c)))
    },
    onError: fail,
    onSettled: () => refreshLists(qc),
  })
}
export function useLeaveGroup(id: number) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => leaveGroup(id), onSuccess: () => refreshLists(qc) })
}
