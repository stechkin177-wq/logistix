import { api } from '../../shared/api/client'
import type { ChatMessage, ChatUser, Conversation, MessagesPage, UnreadSummary } from './types'

const BASE = '/messenger/'
const conv = (id: number) => `${BASE}conversations/${String(id)}/`

export const listChatUsers = (signal?: AbortSignal) => api.get<ChatUser[]>(`${BASE}users/`, undefined, { signal })
export const listConversations = (signal?: AbortSignal) => api.get<Conversation[]>(`${BASE}conversations/`, undefined, { signal })
export const getUnread = (signal?: AbortSignal) => api.get<UnreadSummary>(`${BASE}unread/`, undefined, { signal })

export const openDirect = (user: number) => api.post<Conversation>(`${BASE}conversations/`, { kind: 'direct', user })
export const createGroup = (title: string, users: number[]) => api.post<Conversation>(`${BASE}conversations/`, { kind: 'group', title, users })
export const renameGroup = (id: number, title: string) => api.patch<Conversation>(conv(id), { title })
export const addMembers = (id: number, users: number[]) => api.post<Conversation>(`${conv(id)}members/`, { users })
export const leaveGroup = (id: number) => api.post(`${conv(id)}leave/`)

export interface MessageQuery { after?: number; before?: number; q?: string; limit?: number }
export const listMessages = (id: number, query: MessageQuery, signal?: AbortSignal) =>
  api.get<MessagesPage>(`${conv(id)}messages/`, { after: query.after, before: query.before, q: query.q || undefined, limit: query.limit }, { signal })
export const sendMessage = (id: number, text: string) => api.post<ChatMessage>(`${conv(id)}messages/`, { text })
export const markRead = (id: number) => api.post(`${conv(id)}read/`)
