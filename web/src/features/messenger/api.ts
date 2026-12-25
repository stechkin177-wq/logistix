import { api } from '../../shared/api/client'
import type { ChatMessage, ChatUser, Conversation, ConversationFlags, MessagesPage, SearchHit, SendPayload, ThreadPage, UnreadSummary } from './types'

const BASE = '/messenger/'
const conv = (id: number) => `${BASE}conversations/${String(id)}/`
const msg = (id: number, messageId: number) => `${conv(id)}messages/${String(messageId)}/`

export const listChatUsers = (signal?: AbortSignal) => api.get<ChatUser[]>(`${BASE}users/`, undefined, { signal })
export const listConversations = (signal?: AbortSignal) => api.get<Conversation[]>(`${BASE}conversations/`, undefined, { signal })
export const getUnread = (signal?: AbortSignal) => api.get<UnreadSummary>(`${BASE}unread/`, undefined, { signal })

export const openDirect = (user: number) => api.post<Conversation>(`${BASE}conversations/`, { kind: 'direct', user })
export const createGroup = (title: string, users: number[], icon?: string) =>
  api.post<Conversation>(`${BASE}conversations/`, { kind: 'group', title, users, ...(icon ? { icon } : {}) })
export const updateGroup = (id: number, title: string, icon: string) => api.patch<Conversation>(conv(id), { title, icon })
export const addMembers = (id: number, users: number[]) => api.post<Conversation>(`${conv(id)}members/`, { users })
export const removeMember = (id: number, user: number) => api.delete<Conversation>(`${conv(id)}members/${String(user)}/`)
export const setFlags = (id: number, flags: ConversationFlags) => api.post<Conversation>(`${conv(id)}flags/`, flags)
export const leaveGroup = (id: number) => api.post(`${conv(id)}leave/`)

export interface MessageQuery { after?: number; before?: number; around?: number; since?: string; q?: string; limit?: number }
export const listMessages = (id: number, query: MessageQuery, signal?: AbortSignal) =>
  api.get<MessagesPage>(`${conv(id)}messages/`, { ...query, q: query.q || undefined }, { signal })
export const sendMessage = (id: number, payload: SendPayload) => api.post<ChatMessage>(`${conv(id)}messages/`, payload)
export const editMessage = (id: number, messageId: number, text: string, mentionIds: number[]) =>
  api.patch<ChatMessage>(msg(id, messageId), { text, mention_ids: mentionIds })
export const removeMessage = (id: number, messageId: number) => api.delete<ChatMessage>(msg(id, messageId))
export const reactToMessage = (id: number, messageId: number, emoji: string) => api.post<ChatMessage>(`${msg(id, messageId)}react/`, { emoji })
export const pinMessage = (id: number, messageId: number) => api.post<ChatMessage>(`${msg(id, messageId)}pin/`)
export const forwardMessage = (id: number, messageId: number, conversationIds: number[]) =>
  api.post<{ count: number }>(`${msg(id, messageId)}forward/`, { conversation_ids: conversationIds })
export const getThread = (id: number, messageId: number, signal?: AbortSignal) =>
  api.get<ThreadPage>(`${msg(id, messageId)}thread/`, undefined, { signal })
export const getPinned = (id: number, signal?: AbortSignal) => api.get<{ results: ChatMessage[] }>(`${conv(id)}pinned/`, undefined, { signal })
export const markRead = (id: number) => api.post(`${conv(id)}read/`)
export const searchMessages = (q: string, conversation?: number, signal?: AbortSignal) =>
  api.get<SearchHit[]>(`${BASE}search/`, { q, conversation }, { signal })
