export type ContractKind = 'main' | 'supplement' | 'other'

export interface Contract {
  id: number
  client: number | null
  carrier: number | null
  party_name: string
  kind: ContractKind
  doc_type: number | null
  doc_type_name: string | null
  status: number | null
  status_name: string | null
  template: number | null
  template_name: string | null
  number: string
  date: string
  valid_until: string | null
  title: string
  comment: string
  currency: string
  is_default: boolean
  file_name: string
  has_file: boolean
  /** Документ выдан из HTML-шаблона: содержимое можно править в редакторе. */
  editable?: boolean
  source: 'manual' | 'imported'
  document: number | null
  is_expired: boolean
  in_use: boolean
  trips: { id: number; number: string }[]
  trips_count: number
  created_by_name: string | null
  created_at: string
}

export interface ContractPayload {
  client?: number
  carrier?: number
  kind?: ContractKind
  doc_type?: number | null
  status?: number | null
  template?: number | null
  number: string
  date: string
  valid_until: string | null
  title: string
  comment: string
  currency: string
  is_default: boolean
}

export interface BankAccount {
  id: number
  client: number | null
  carrier: number | null
  legal_entity: number | null
  bank: string
  bic: string
  iban: string
  kbe: string
  currency: string
  is_default: boolean
  note: string
  created_at: string
  bank_ref?: number | null
  swift?: string
  transit_account?: string
  corr_account?: string
  correspondent_bank?: string
  is_currency_default?: boolean
}

export type BankAccountPayload = Pick<BankAccount, 'bank' | 'bic' | 'iban' | 'kbe' | 'currency' | 'note'> & {
  bank_ref?: number | null
  swift?: string
  transit_account?: string
  corr_account?: string
  correspondent_bank?: string
  is_currency_default?: boolean
  client?: number
  carrier?: number
  legal_entity?: number
  is_default?: boolean
}

export type PartyOwner = { kind: 'client' | 'carrier'; id: number }

/** Владелец банковских счетов: сторона (клиент, перевозчик) или юрлицо нашей компании. */
export type AccountOwner = PartyOwner | { kind: 'legal_entity'; id: number }

/** Право на изменение счетов владельца - по разделу (как OwnerSectionPermission на сервере). */
export const accountPermission = (owner: AccountOwner) =>
  owner.kind === 'client' ? 'clients.update' : owner.kind === 'carrier' ? 'carriers.update' : 'company.update'
