export interface ChatUser { id: number; name: string }

export interface LastMessage { text: string; author_name: string; created_at: string; mine: boolean }

export interface Conversation {
  id: number
  kind: 'direct' | 'group'
  /** Личный разговор - имя собеседника, группа - её название. */
  title: string
  members: ChatUser[]
  unread: number
  last_message_at: string
  last_message: LastMessage | null
}

export interface ChatMessage {
  id: number
  text: string
  author: number | null
  author_name: string
  created_at: string
  mine: boolean
}

export interface MessagesPage { results: ChatMessage[]; has_more: boolean; last_read_id: number }

export interface UnreadSummary { total: number; conversations: Conversation[] }
