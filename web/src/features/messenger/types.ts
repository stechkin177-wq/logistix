export interface ChatUser { id: number; name: string; phone: string }

export interface Member extends ChatUser { is_admin: boolean }

export interface LastMessage { text: string; removed: boolean; author_name: string; created_at: string; mine: boolean }

/** Кто из остальных участников до какого сообщения дочитал (по ним строятся галочки «прочитано»). */
export interface Reader { id: number; name: string; last_read_id: number }

export interface Conversation {
  id: number
  kind: 'direct' | 'group'
  /** Личный разговор - имя собеседника, группа - её название. */
  title: string
  /** Значок группы: data:image/... (пусто - стандартный). */
  icon: string
  is_admin: boolean
  /** Вышел из группы (или убран): переписка читается, писать нельзя. */
  left: boolean
  /** Личные пометки: избранный (наверху списка) и в архиве. */
  starred: boolean
  archived: boolean
  members: Member[]
  unread: number
  /** Непрочитанных сообщений, в которых позвали меня через «@». */
  mentions: number
  last_message_at: string
  readers: Reader[]
  last_message: LastMessage | null
}

export interface Reaction { emoji: string; count: number; mine: boolean; names: string[] }

export interface ReplyRef { id: number; author_name: string; text: string; removed: boolean }

export interface ChatMessage {
  id: number
  text: string
  author: number | null
  author_name: string
  created_at: string
  updated_at: string
  edited_at: string | null
  removed: boolean
  mine: boolean
  reply_to: ReplyRef | null
  mentions: number[]
  reactions: Reaction[]
  pinned_at: string | null
  forwarded_from_name: string
  thread_root: number | null
  thread_count: number
  thread_has_new: boolean
}

export interface MessagesPage { results: ChatMessage[]; has_more: boolean; has_newer: boolean; last_read_id: number; /** время сервера до чтения: с него начнётся следующий опрос */ synced_at?: string }

export interface ThreadPage { root: ChatMessage; results: ChatMessage[] }

export interface SearchHit {
  id: number
  conversation_id: number
  conversation_title: string
  author_name: string
  mine: boolean
  text: string
  thread_root: number | null
  created_at: string
}

export interface UnreadSummary { total: number; conversations: Conversation[] }

export interface SendPayload {
  text: string
  reply_to?: number | null
  quote?: string | null
  mention_ids?: number[]
  thread_root?: number | null
}

export interface ConversationFlags { starred?: boolean; archived?: boolean }
