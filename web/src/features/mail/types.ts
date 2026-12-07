export type MailSecurity = 'ssl' | 'starttls' | 'none'
export type MailState = 'draft' | 'sent' | 'failed'

/** Ящик компании: пароль сервер никогда не отдаёт, только признак has_password. */
export interface MailAccount {
  id: number
  name: string
  send_only: boolean
  host: string
  port: number
  security: MailSecurity
  username: string
  has_password: boolean
  from_email: string
  from_name: string
  is_active: boolean
  is_default: boolean
  signature: string
  /** id пользователя-владельца; null - общий ящик компании. */
  owner: number | null
  owner_name: string
}

/** Ящик для выбора «От кого» в письме (без настроек сервера). */
export interface MailSender {
  id: number
  name: string
  from_email: string
  from_name: string
  is_default: boolean
  signature: string
  owner: number | null
}

export interface MailStatus { configured: boolean; from_email: string; accounts: MailSender[] }

export interface MailRecipients { to: string[]; party: { kind: 'client' | 'carrier'; id: number; name: string } | null }

export interface MailAttachmentRef {
  id: number
  document: number | null
  filename: string
  kind: 'document' | 'file'
  size: number
}

export interface MailAccountForm {
  name: string
  send_only: boolean
  is_default: boolean
  signature: string
  host: string
  port: number
  security: MailSecurity
  username: string
  /** Пустая строка при изменении - прежний пароль сохраняется. */
  password: string
  from_email: string
  from_name: string
  is_active: boolean
  owner: number | null
}

export interface MailTemplate {
  id: number
  name: string
  subject: string
  body: string
}

export interface MailMessage {
  id: number
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  body_html: string
  account: number | null
  from_email: string | null
  state: MailState
  error: string
  sent_at: string | null
  attempts: number
  order: number | null
  order_number: string | null
  trip: number | null
  trip_number: string | null
  client: number | null
  client_name: string | null
  carrier: number | null
  carrier_name: string | null
  created_by_name: string
  created_at: string
  attachments: MailAttachmentRef[]
}

export interface MailCompose {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  body_html: string
  account?: number | null
  order?: number | null
  trip?: number | null
  client?: number | null
  carrier?: number | null
  attachments?: number[]
  files?: number[]
  send: boolean
}

/** Привязка письма к объекту (для кнопки «Написать письмо» в карточках). */
export interface MailContext {
  order?: number
  trip?: number
  client?: number
  carrier?: number
  /** Выданный документ: по нему подставляются адреса контрагента. */
  document?: number
  /** Счёт для подстановок шаблона. */
  invoice?: number
  /** Адрес получателя по умолчанию (например, email клиента). */
  to?: string
}
