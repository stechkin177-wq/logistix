export type PartyKind = 'clients' | 'carriers'
export type PartyStatus = 'active' | 'inactive'

export interface Contact {
  id: number
  name: string
  position: string
  phone: string
  email: string
  document_name?: string
  comment?: string
  is_primary?: boolean
  is_signer?: boolean
}

export type ChannelKind = 'phone' | 'email' | 'address' | 'link'

export interface ContactChannel {
  id?: number
  kind: ChannelKind
  value: string
}

/** Контакт карточки (GET /contacts/): с «ФИО для документов», признаками и способами связи. */
export interface PartyContact extends Contact {
  client: number | null
  carrier: number | null
  document_name: string
  comment: string
  is_primary: boolean
  is_signer: boolean
  channels: ContactChannel[]
}

export type NotifyLanguage = 'ru' | 'kk' | 'en'
export type MainCode = 'bin_iin' | 'inn' | 'rnn' | 'vat_number' | 'vat_payer_code' | 'okpo' | 'kpp' | 'ogrn'
export const MAIN_CODES: MainCode[] = ['bin_iin', 'inn', 'rnn', 'vat_number', 'vat_payer_code', 'okpo', 'kpp', 'ogrn']
export const CODE_FIELDS = ['inn', 'rnn', 'vat_number', 'vat_payer_code', 'okpo', 'kpp', 'ogrn'] as const
export type CodeField = (typeof CODE_FIELDS)[number]

export interface PartyBase {
  id: number
  name: string
  bin_iin: string
  type: number | null
  type_name: string | null
  status: PartyStatus
  notes: string
  address: string
  bank: string
  iban: string
  contacts: Contact[]
  contacts_count: number
  addresses_count: number
  documents_count?: number
  accounts?: { id: number }[]
  labels?: import('../labels/types').LabelRef[]
  created_at: string
  full_name: string
  working_name: string
  activity: number | null
  activity_name: string | null
  notify_language: NotifyLanguage
  managers: number[]
  managers_info: { id: number; name: string }[]
  inn: string
  rnn: string
  vat_number: string
  vat_payer_code: string
  okpo: string
  kpp: string
  ogrn: string
  main_code: MainCode
  payment_delay_days: number | null
  payment_delay_condition: number | null
  payment_delay_condition_name: string | null
  payment_terms: string
  invoice_email: string
  work_allowed: boolean
  credit_limit: string
}

export interface Client extends PartyBase {
  orders_count: number
}

export interface Carrier extends PartyBase {
  rating: string | null
  geography: number[]
  geography_names: string[]
  permits: number[]
  permits_names: string[]
  vehicles_count: number
  /** Рейсов у перевозчика (без удалённых). */
  trips_count?: number
}

export type Party = Client | Carrier

export interface PartyListParams {
  q: string
  type: number | null
  status: '' | PartyStatus
  /** Дата создания с-по (ГГГГ-ММ-ДД, включительно). */
  created_from?: string
  created_to?: string
  /** только с долгом: клиент должен нам / мы должны перевозчику */
  hasDebt?: boolean
  ordering: string
  page: number
  pageSize: number
}

/** Контакт в теле запроса: id есть у существующих (заменяют набор целиком). */
export interface ContactPayload {
  id?: number
  name: string
  position: string
  phone: string
  email: string
}

export type PartyPayload = {
  name: string
  bin_iin: string
  type: number | null
  status: PartyStatus
  notes: string
  address: string
  bank?: string
  iban?: string
  /** Не передаётся из карточки: контакты там ведутся отдельной вкладкой. */
  contacts?: ContactPayload[]
  credit_limit?: string
  rating?: string | null
  full_name?: string
  working_name?: string
  activity?: number | null
  notify_language?: NotifyLanguage
  managers?: number[]
  main_code?: MainCode
  payment_delay_days?: number | null
  payment_delay_condition?: number | null
  payment_terms?: string
  invoice_email?: string
  work_allowed?: boolean
  geography?: number[]
  permits?: number[]
} & Partial<Record<CodeField, string>>
