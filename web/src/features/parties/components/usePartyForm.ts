import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useSaveParty } from '../hooks'
import { CODE_FIELDS, type Carrier, type MainCode, type NotifyLanguage, type Party, type PartyKind, type PartyPayload, type PartyStatus } from '../types'
import { newContactRow, type ContactRow } from './ContactsEditor'

export interface PartyFormState {
  name: string
  bin_iin: string
  type: string
  status: PartyStatus
  notes: string
  address: string
  bank: string
  iban: string
  credit_limit: string
  rating: string
  contacts: ContactRow[]
  full_name: string
  working_name: string
  activity: string
  notify_language: NotifyLanguage
  managers: number[]
  inn: string
  rnn: string
  vat_number: string
  vat_payer_code: string
  okpo: string
  kpp: string
  ogrn: string
  main_code: MainCode
  payment_delay_days: string
  payment_delay_condition: string
  payment_terms: string
  invoice_email: string
  work_allowed: boolean
  geography: number[]
  permits: number[]
}

export function initialPartyState(kind: PartyKind, party: Party | null): PartyFormState {
  return {
    name: party?.name ?? '',
    bin_iin: party?.bin_iin ?? '',
    type: party?.type != null ? String(party.type) : '',
    status: party?.status ?? 'active',
    notes: party?.notes ?? '',
    address: party?.address ?? '',
    bank: party?.bank ?? '',
    iban: party?.iban ?? '',
    credit_limit: party?.credit_limit ?? '0',
    rating: kind === 'carriers' && party ? ((party as Carrier).rating ?? '') : '',
    contacts: (party?.contacts ?? []).map((c) => newContactRow({ ...c })),
    full_name: party?.full_name ?? '',
    working_name: party?.working_name ?? '',
    activity: party?.activity != null ? String(party.activity) : '',
    notify_language: party?.notify_language ?? 'ru',
    managers: party?.managers ?? [],
    inn: party?.inn ?? '',
    rnn: party?.rnn ?? '',
    vat_number: party?.vat_number ?? '',
    vat_payer_code: party?.vat_payer_code ?? '',
    okpo: party?.okpo ?? '',
    kpp: party?.kpp ?? '',
    ogrn: party?.ogrn ?? '',
    main_code: party?.main_code ?? 'bin_iin',
    payment_delay_days: party?.payment_delay_days != null ? String(party.payment_delay_days) : '',
    payment_delay_condition: party?.payment_delay_condition != null ? String(party.payment_delay_condition) : '',
    payment_terms: party?.payment_terms ?? '',
    invoice_email: party?.invoice_email ?? '',
    work_allowed: party?.work_allowed ?? true,
    geography: kind === 'carriers' && party ? (party as Carrier).geography : [],
    permits: kind === 'carriers' && party ? (party as Carrier).permits : [],
  }
}

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/
const RATING_RE = /^[0-5](\.\d)?$/
export const PARTY_FIELD_PATHS = /^(name|bin_iin|type|status|notes|address|bank|iban|credit_limit|rating|full_name|working_name|activity|notify_language|managers|inn|rnn|vat_number|vat_payer_code|okpo|kpp|ogrn|main_code|payment_delay_days|payment_delay_condition|payment_terms|invoice_email|work_allowed|geography|permits|contacts(\.\d+\.(name|position|phone|email))?)$/

export function validateParty(kind: PartyKind, form: PartyFormState, t: (key: string) => string, requireIds = false): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!form.name.trim()) errors.name = t('errors.requiredField')
  // новый клиент или перевозчик: БИН/ИИН и тип обязательны
  if (requireIds && !form.bin_iin.trim()) errors.bin_iin = t('errors.requiredField')
  if (requireIds && !form.type) errors.type = t('errors.requiredField')
  if (!MONEY_RE.test(form.credit_limit.trim())) errors.credit_limit = t('errors.invalidNumber')
  if (form.payment_delay_days.trim() && !/^\d{1,4}$/.test(form.payment_delay_days.trim())) errors.payment_delay_days = t('errors.invalidNumber')
  if (form.invoice_email.trim() && !/^\S+@\S+\.\S+$/.test(form.invoice_email.trim())) errors.invoice_email = t('parties.invalidEmail')
  if (kind === 'carriers' && form.rating.trim() && !RATING_RE.test(form.rating.trim())) errors.rating = t('parties.ratingRange')
  form.contacts.forEach((c, i) => {
    if (!c.name.trim()) errors[`contacts.${i}.name`] = t('errors.requiredField')
    if (!c.phone.trim()) errors[`contacts.${i}.phone`] = t('errors.requiredField')
  })
  return errors
}

/**
 * includeBank=false: карточка стороны, где счета ведутся отдельно (единый источник), bank/iban не
 * отправляются. full=true - карточка: все поля и без контактов (они на своей вкладке); иначе окно
 * создания с контактами списком.
 */
export function partyPayload(kind: PartyKind, form: PartyFormState, includeBank = true, full = false): PartyPayload {
  const base: PartyPayload = {
    name: form.name.trim(),
    bin_iin: form.bin_iin.trim(),
    type: form.type ? Number(form.type) : null,
    status: form.status,
    notes: form.notes,
    address: form.address.trim(),
    credit_limit: form.credit_limit.trim(),
    ...(includeBank ? { bank: form.bank.trim(), iban: form.iban.trim() } : {}),
    ...(kind === 'carriers' ? { rating: form.rating.trim() || null } : {}),
  }
  if (!full) {
    return {
      ...base,
      contacts: form.contacts.map((c) => ({
        ...(c.id !== undefined ? { id: c.id } : {}),
        name: c.name.trim(),
        position: c.position,
        phone: c.phone,
        email: c.email,
      })),
    }
  }
  const codes = Object.fromEntries(CODE_FIELDS.map((f) => [f, form[f].trim()]))
  return {
    ...base,
    ...codes,
    full_name: form.full_name.trim(),
    working_name: form.working_name.trim(),
    activity: form.activity ? Number(form.activity) : null,
    notify_language: form.notify_language,
    managers: form.managers,
    main_code: form.main_code,
    payment_delay_days: form.payment_delay_days.trim() ? Number(form.payment_delay_days) : null,
    payment_delay_condition: form.payment_delay_condition ? Number(form.payment_delay_condition) : null,
    payment_terms: form.payment_terms.trim(),
    invoice_email: form.invoice_email.trim(),
    work_allowed: form.work_allowed,
    ...(kind === 'carriers' ? { geography: form.geography, permits: form.permits } : {}),
  }
}

export interface PartyFormApi {
  form: PartyFormState
  set: <K extends keyof PartyFormState>(key: K, value: PartyFormState[K]) => void
  errors: FormErrors
  submit: () => void
  isPending: boolean
  editing: boolean
  canSave: boolean
  typeOptions: { value: string; label: string }[]
}

/**
 * Состояние и сохранение формы клиента/перевозчика: общее для окна создания и страницы карточки.
 * onSaved вызывается после успешного сохранения.
 */
export function usePartyForm(
  kind: PartyKind,
  party: Party | null,
  onSaved?: (saved: Party) => void,
  options: { includeBank?: boolean; full?: boolean } = {},
) {
  const { t } = useTranslation()
  const [form, setForm] = useState(() => initialPartyState(kind, party))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const formRef = useRef<HTMLFormElement>(null)
  const save = useSaveParty(kind)
  const editing = party !== null
  const canSave = useCanWrite(`${kind}.${editing ? 'update' : 'create'}`)
  const types = useHandbookValues(kind === 'clients' ? 'client_type' : 'carrier_type')
  const typeOptions = selectableValues(types.all, party?.type).map((v) => ({ value: String(v.id), label: v.name }))
  useFocusInvalid(formRef, errors)

  const set = <K extends keyof PartyFormState>(key: K, value: PartyFormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
  }

  const submit = () => {
    const local = validateParty(kind, form, t, !editing && typeOptions.length > 0)
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate(
      { id: party?.id ?? null, body: partyPayload(kind, form, options.includeBank ?? true, options.full ?? false) },
      {
        onSuccess: (saved) => { onSaved?.(saved) },
        onError: (error) => { setErrors(serverErrors(error, t, (path) => PARTY_FIELD_PATHS.test(path))) },
      },
    )
  }

  // formRef отдельно от api: объект с ref нельзя читать при отрисовке (правило react-hooks/refs)
  const api: PartyFormApi = { form, set, errors, submit, isPending: save.isPending, editing, canSave, typeOptions }
  return { api, formRef }
}
