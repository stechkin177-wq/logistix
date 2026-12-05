import { useTranslation } from 'react-i18next'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Select } from '../../../shared/ui/Select'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { CODE_FIELDS, MAIN_CODES, type Party, type PartyKind } from '../types'
import type { PartyFormApi } from './usePartyForm'

type Api = Pick<PartyFormApi, 'form' | 'set' | 'errors' | 'typeOptions'>

/** Основные поля: название, БИН/ИИН, тип, статус, кредитный лимит или рейтинг, примечание. */
export function PartyMainFields({ kind, api }: { kind: PartyKind; api: Api }) {
  const { t } = useTranslation()
  const { form, set, errors, typeOptions } = api
  const f = errors.fields
  return (
    <div className="space-y-3">
      <TextField label={t('parties.name')} required value={form.name} error={f.name} onChange={(e) => { set('name', e.target.value) }} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField label={t('parties.binIin')} inputMode="numeric" value={form.bin_iin} error={f.bin_iin} hint={t('parties.binHint')} onChange={(e) => { set('bin_iin', e.target.value) }} />
        <Select label={t('parties.type')} value={form.type} placeholder={t('common.none')} options={typeOptions} error={f.type} onChange={(v) => { set('type', v) }} />
        <Select
          label={t('common.status')}
          value={form.status}
          error={f.status}
          options={[
            { value: 'active', label: t('common.active') },
            { value: 'inactive', label: t('common.inactive') },
          ]}
          onChange={(v) => { set('status', v === 'inactive' ? 'inactive' : 'active') }}
        />
        {kind === 'clients' ? (
          <TextField label={t('parties.creditLimit')} inputMode="decimal" value={form.credit_limit} error={f.credit_limit} onChange={(e) => { set('credit_limit', e.target.value) }} />
        ) : (
          <TextField label={t('parties.rating')} inputMode="decimal" value={form.rating} error={f.rating} hint={t('parties.ratingHint')} onChange={(e) => { set('rating', e.target.value) }} />
        )}
      </div>
      <TextArea label={t('parties.notes')} value={form.notes} error={f.notes} onChange={(e) => { set('notes', e.target.value) }} />
    </div>
  )
}

/** Только адрес (банковские счета в карточке ведутся отдельным блоком). */
export function PartyAddressField({ api }: { api: Api }) {
  const { t } = useTranslation()
  return <TextField label={t('parties.address')} value={api.form.address} error={api.errors.fields.address} onChange={(e) => { api.set('address', e.target.value) }} />
}

/** Адрес и банковские реквизиты (одна пара банк/IBAN; расширение до нескольких счетов - в техническом предложении). */
export function PartyRequisitesFields({ api }: { api: Api }) {
  const { t } = useTranslation()
  const { form, set, errors } = api
  const f = errors.fields
  return (
    <div className="space-y-3">
      <TextField label={t('parties.address')} value={form.address} error={f.address} onChange={(e) => { set('address', e.target.value) }} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField label={t('parties.bank')} value={form.bank} error={f.bank} onChange={(e) => { set('bank', e.target.value) }} />
        <TextField label={t('parties.iban')} value={form.iban} error={f.iban} hint={t('parties.ibanHint')} onChange={(e) => { set('iban', e.target.value) }} />
      </div>
    </div>
  )
}

const LANGUAGES = ['ru', 'kk', 'en'] as const

const mark = (list: number[], id: number, on: boolean): number[] => (on ? [...list, id] : list.filter((x) => x !== id))

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{children}</h3>
}

/** Список флажков по значениям справочника (география, допуски). */
function HandbookChecks({ legend, code, selected, onChange }: { legend: string; code: string; selected: number[]; onChange: (ids: number[]) => void }) {
  const hb = useHandbookValues(code)
  const rows = hb.all.filter((v) => v.is_active || selected.includes(v.id))
  if (!hb.allowed || rows.length === 0) return null
  return (
    <fieldset className="md:col-span-2">
      <legend className="mb-1 text-xs font-medium text-muted">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {rows.map((v) => (
          <Checkbox key={v.id} label={v.name} checked={selected.includes(v.id)} onChange={(e) => { onChange(mark(selected, v.id, e.target.checked)) }} />
        ))}
      </div>
    </fieldset>
  )
}

/** Полная вкладка «Основное» карточки: компания, регистрационные коды, условия работы. */
export function PartyCardFields({ kind, party, api }: { kind: PartyKind; party: Party; api: Api }) {
  const { t } = useTranslation()
  const { form, set, errors, typeOptions } = api
  const f = errors.fields
  const activity = useHandbookValues('activity_kind')
  const delay = useHandbookValues('payment_delay_condition')
  const users = useUsers()
  const activeUsers = users.users.filter((u) => u.is_active || form.managers.includes(u.user_id))
  return (
    <div className="space-y-5">
      <section>
        <SectionTitle>{t('parties.sectionCompany')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField label={t('parties.companyName')} required value={form.name} error={f.name} onChange={(e) => { set('name', e.target.value) }} />
          <TextField label={t('parties.legalAddress')} value={form.address} error={f.address} onChange={(e) => { set('address', e.target.value) }} />
          <TextField label={t('parties.fullName')} value={form.full_name} error={f.full_name} onChange={(e) => { set('full_name', e.target.value) }} />
          <TextField label={t('parties.workingName')} value={form.working_name} error={f.working_name} onChange={(e) => { set('working_name', e.target.value) }} />
          {activity.allowed ? (
            <Select label={t('parties.activity')} value={form.activity} placeholder={t('common.none')} options={selectableValues(activity.all, party.activity).map((v) => ({ value: String(v.id), label: v.name }))} error={f.activity} onChange={(v) => { set('activity', v) }} />
          ) : null}
          <Select label={t('parties.notifyLanguage')} value={form.notify_language} options={LANGUAGES.map((l) => ({ value: l, label: t(`parties.languages.${l}`) }))} error={f.notify_language} onChange={(v) => { set('notify_language', LANGUAGES.find((l) => l === v) ?? 'ru') }} />
          <Select label={t('parties.type')} value={form.type} placeholder={t('common.none')} options={typeOptions} error={f.type} onChange={(v) => { set('type', v) }} />
          <Select
            label={t('common.status')}
            value={form.status}
            error={f.status}
            options={[
              { value: 'active', label: t('common.active') },
              { value: 'inactive', label: t('common.inactive') },
            ]}
            onChange={(v) => { set('status', v === 'inactive' ? 'inactive' : 'active') }}
          />
          {kind === 'carriers' ? (
            <>
              <TextField label={t('parties.rating')} inputMode="decimal" value={form.rating} error={f.rating} hint={t('parties.ratingHint')} onChange={(e) => { set('rating', e.target.value) }} />
              <span className="hidden md:block" />
              <HandbookChecks legend={t('parties.geography')} code="work_region" selected={form.geography} onChange={(ids) => { set('geography', ids) }} />
              <HandbookChecks legend={t('parties.permits')} code="carrier_permit" selected={form.permits} onChange={(ids) => { set('permits', ids) }} />
            </>
          ) : null}
          {users.allowed ? (
            <fieldset className="md:col-span-2">
              <legend className="mb-1 text-xs font-medium text-muted">{t('parties.managers')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {activeUsers.map((u) => (
                  <Checkbox key={u.user_id} label={userLabel(u)} checked={form.managers.includes(u.user_id)} onChange={(e) => { set('managers', mark(form.managers, u.user_id, e.target.checked)) }} />
                ))}
              </div>
              {f.managers ? <p className="text-xs text-red-600">{f.managers}</p> : null}
            </fieldset>
          ) : (
            <p className="text-sm md:col-span-2">
              <span className="text-xs font-medium text-muted">{t('parties.managers')}: </span>
              {party.managers_info.map((m) => m.name).join(', ') || '—'}
            </p>
          )}
        </div>
      </section>

      <section>
        <SectionTitle>{t('parties.sectionCodes')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Select label={t('parties.mainCode')} value={form.main_code} hint={t('parties.mainCodeHint')} options={MAIN_CODES.map((c) => ({ value: c, label: t(`parties.codes.${c}`) }))} error={f.main_code} onChange={(v) => { set('main_code', MAIN_CODES.find((c) => c === v) ?? 'bin_iin') }} />
          <TextField label={t('parties.codes.bin_iin')} inputMode="numeric" value={form.bin_iin} error={f.bin_iin} hint={t('parties.binHint')} onChange={(e) => { set('bin_iin', e.target.value) }} />
          {CODE_FIELDS.map((c) => (
            <TextField key={c} label={t(`parties.codes.${c}`)} value={form[c]} error={f[c]} onChange={(e) => { set(c, e.target.value) }} />
          ))}
        </div>
      </section>

      <section>
        <SectionTitle>{t('parties.sectionTerms')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <TextField label={t('parties.creditLimit')} inputMode="decimal" value={form.credit_limit} error={f.credit_limit} hint={kind === 'clients' ? t('parties.creditHint') : undefined} onChange={(e) => { set('credit_limit', e.target.value) }} />
          <TextField label={t('parties.paymentDelay')} inputMode="numeric" value={form.payment_delay_days} error={f.payment_delay_days} onChange={(e) => { set('payment_delay_days', e.target.value) }} />
          {delay.allowed ? (
            <Select label={t('parties.delayCondition')} value={form.payment_delay_condition} placeholder={t('common.none')} options={selectableValues(delay.all, party.payment_delay_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={f.payment_delay_condition} onChange={(v) => { set('payment_delay_condition', v) }} />
          ) : null}
          <TextField fieldClassName="lg:col-span-2" label={t('parties.paymentTerms')} value={form.payment_terms} error={f.payment_terms} onChange={(e) => { set('payment_terms', e.target.value) }} />
          <TextField label={t('parties.invoiceEmail')} type="email" value={form.invoice_email} error={f.invoice_email} onChange={(e) => { set('invoice_email', e.target.value) }} />
        </div>
        <div className="mt-3">
          <Checkbox label={t('parties.workAllowed')} checked={form.work_allowed} onChange={(e) => { set('work_allowed', e.target.checked) }} />
          <p className="ml-6 text-xs text-muted">{t(kind === 'clients' ? 'parties.workAllowedHintClient' : 'parties.workAllowedHintCarrier')}</p>
        </div>
        <div className="mt-3">
          <TextArea label={t('parties.notes')} value={form.notes} error={f.notes} onChange={(e) => { set('notes', e.target.value) }} />
        </div>
      </section>
    </div>
  )
}
