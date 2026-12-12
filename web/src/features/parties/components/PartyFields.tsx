import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { MultiSelect } from '../../../shared/ui/MultiSelect'
import { Select } from '../../../shared/ui/Select'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { useFormat } from '../../../shared/format/useFormat'
import { CODE_FIELDS, type MainCode, type Party, type PartyKind } from '../types'
import { AddChips, useOptionalFields } from './AddChips'
import type { PartyFormApi } from './usePartyForm'
import { FIELD_CLASS, LABEL_CLASS } from '../../../shared/ui/fieldStyles'

type Api = Pick<PartyFormApi, 'form' | 'set' | 'errors' | 'typeOptions' | 'editing'>

/** Основные поля: название, БИН/ИИН, тип, статус, кредитный лимит или рейтинг, примечание. */
export function PartyMainFields({ kind, api }: { kind: PartyKind; api: Api }) {
  const { t } = useTranslation()
  const { form, set, errors, typeOptions } = api
  const f = errors.fields
  return (
    <div className="space-y-3">
      <TextField label={t('parties.name')} required value={form.name} error={f.name} onChange={(e) => { set('name', e.target.value) }} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField label={t('parties.binIin')} required={!api.editing} inputMode="numeric" value={form.bin_iin} error={f.bin_iin} hint={t('parties.binHint')} onChange={(e) => { set('bin_iin', e.target.value) }} />
        <Select label={t('parties.type')} required={!api.editing && typeOptions.length > 0} value={form.type} placeholder={t('common.none')} options={typeOptions} error={f.type} onChange={(v) => { set('type', v) }} />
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
    </div>
  )
}

/** Примечание: в окне создания стоит в самом низу, после реквизитов и контактов. */
export function PartyNotesField({ api }: { api: Api }) {
  const { t } = useTranslation()
  return <TextArea label={t('parties.notes')} value={api.form.notes} error={api.errors.fields.notes} onChange={(e) => { api.set('notes', e.target.value) }} />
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

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{children}</h3>
}

/** Мультивыбор по значениям справочника (география, допуски) - выпадающим списком. */
function HandbookMulti({ label, code, selected, onChange }: { label: string; code: string; selected: number[]; onChange: (ids: number[]) => void }) {
  const hb = useHandbookValues(code)
  const rows = hb.all.filter((v) => v.is_active || selected.includes(v.id))
  if (!hb.allowed) return null
  return <MultiSelect label={label} options={rows.map((v) => ({ value: v.id, label: v.name }))} value={selected} onChange={onChange} />
}

const empty = (v: string) => v.trim() === ''
const zero = (v: string) => v.trim() === '' || Number(v) === 0

/**
 * Вкладка «Основное» карточки (как в TransPRO): всегда видны только главные поля, остальные предлагаются кнопками
 * «+ Название» и появляются после нажатия либо сразу, если уже заполнены. Подвал с «Сохранить» - в самой форме.
 */
export function PartyCardFields({ kind, party, api, footer }: { kind: PartyKind; party: Party; api: Api; footer?: ReactNode }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const { form, set, errors } = api
  const f = errors.fields
  const activity = useHandbookValues('activity_kind')
  const delay = useHandbookValues('payment_delay_condition')
  const users = useUsers()
  const carrier = kind === 'carriers'
  const activeUsers = users.users.filter((u) => u.is_active || form.managers.includes(u.user_id))
  const typeLabel = t(carrier ? 'parties.typeCarrier' : 'parties.typeClient')
  const optional = useOptionalFields([
    ...(empty(form.full_name) ? [] : ['full_name']),
    ...(empty(form.working_name) ? [] : ['working_name']),
    ...(form.activity ? ['activity'] : []),
    ...(form.notify_language !== 'ru' ? ['notify_language'] : []),
    ...(form.type ? ['type'] : []),
    ...(empty(form.address) && carrier ? [] : ['address']),
    ...(carrier && (form.geography.length > 0) ? ['geography'] : []),
    ...(carrier && form.permits.length > 0 ? ['permits'] : []),
    ...CODE_FIELDS.filter((c) => !empty(form[c])),
    ...(zero(form.credit_limit) ? [] : ['credit_limit']),
    ...(empty(form.payment_delay_days) ? [] : ['payment_delay_days']),
    ...(form.payment_delay_condition ? ['payment_delay_condition'] : []),
    ...(empty(form.payment_terms) ? [] : ['payment_terms']),
    ...(empty(form.invoice_email) ? [] : ['invoice_email']),
  ])
  const chip = (key: string, label: string, hidden = false) => ({ key, label, hidden })
  const companyChips = [
    chip('full_name', t('parties.fullName')),
    chip('working_name', t('parties.workingName')),
    chip('activity', t('parties.activity'), !activity.allowed),
    chip('notify_language', t('parties.notifyLanguage')),
    chip('type', typeLabel),
    chip('address', t('parties.legalAddress')),
    ...(carrier ? [chip('geography', t('parties.geography')), chip('permits', t('parties.permits'))] : []),
  ].filter((c) => !c.hidden && !optional.isShown(c.key))
  const codeChips = CODE_FIELDS.filter((c) => !optional.isShown(c)).map((c) => ({ key: c, label: t(`parties.codes.${c}`) }))
  const termChips = [
    chip('credit_limit', t('parties.creditLimit')),
    chip('payment_delay_days', t('parties.paymentDelay')),
    chip('payment_delay_condition', t('parties.delayCondition'), !delay.allowed),
    chip('payment_terms', t('parties.paymentTerms')),
    chip('invoice_email', t('parties.invoiceEmail')),
  ].filter((c) => !c.hidden && !optional.isShown(c.key))
  const shownCodes: (MainCode)[] = ['bin_iin', ...CODE_FIELDS.filter((c) => optional.isShown(c))]
  const mainCode = shownCodes.includes(form.main_code) ? form.main_code : 'bin_iin'

  return (
    <div className="max-w-4xl space-y-6">
      <section>
        <SectionTitle>{t('parties.sectionCompany')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField label={t('parties.companyName')} required value={form.name} error={f.name} onChange={(e) => { set('name', e.target.value) }} />
          {carrier ? (
            <TextField label={t('parties.rating')} inputMode="decimal" value={form.rating} error={f.rating} hint={t('parties.ratingHint')} onChange={(e) => { set('rating', e.target.value) }} />
          ) : null}
          {optional.isShown('full_name') ? <TextField label={t('parties.fullName')} value={form.full_name} error={f.full_name} onChange={(e) => { set('full_name', e.target.value) }} /> : null}
          {optional.isShown('working_name') ? <TextField label={t('parties.workingName')} value={form.working_name} error={f.working_name} onChange={(e) => { set('working_name', e.target.value) }} /> : null}
          {optional.isShown('activity') && activity.allowed ? (
            <Select label={t('parties.activity')} value={form.activity} placeholder={t('common.none')} options={selectableValues(activity.all, party.activity).map((v) => ({ value: String(v.id), label: v.name }))} error={f.activity} onChange={(v) => { set('activity', v) }} />
          ) : null}
          {optional.isShown('notify_language') ? (
            <Select label={t('parties.notifyLanguage')} value={form.notify_language} options={LANGUAGES.map((l) => ({ value: l, label: t(`parties.languages.${l}`) }))} error={f.notify_language} onChange={(v) => { set('notify_language', LANGUAGES.find((l) => l === v) ?? 'ru') }} />
          ) : null}
          {optional.isShown('type') ? <Select label={typeLabel} value={form.type} placeholder={t('common.none')} options={api.typeOptions} error={f.type} onChange={(v) => { set('type', v) }} /> : null}
          {optional.isShown('address') ? <TextField label={t('parties.legalAddress')} value={form.address} error={f.address} onChange={(e) => { set('address', e.target.value) }} /> : null}
          {optional.isShown('geography') ? <HandbookMulti label={t('parties.geography')} code="work_region" selected={form.geography} onChange={(ids) => { set('geography', ids) }} /> : null}
          {optional.isShown('permits') ? <HandbookMulti label={t('parties.permits')} code="carrier_permit" selected={form.permits} onChange={(ids) => { set('permits', ids) }} /> : null}
          {users.allowed ? (
            <MultiSelect
              fieldClassName="md:col-span-2"
              label={t('parties.managers')}
              placeholder={t('common.notAssigned')}
              options={activeUsers.map((u) => ({ value: u.user_id, label: userLabel(u) }))}
              value={form.managers}
              error={f.managers}
              onChange={(ids) => { set('managers', ids) }}
            />
          ) : (
            <div className="space-y-1 md:col-span-2">
              <span className={LABEL_CLASS}>{t('parties.managers')}</span>
              <div className={`${FIELD_CLASS} flex items-center truncate bg-surface-2/60`}>
                {party.managers_info.map((m) => m.name).join(', ') || '—'}
              </div>
            </div>
          )}
        </div>
        <AddChips className="mt-3" items={companyChips} onAdd={optional.open} />
      </section>

      <section>
        <SectionTitle>{t('parties.sectionCodes')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shownCodes.map((c) => (
            <div key={c}>
              <TextField
                label={t(`parties.codes.${c}`)}
                inputMode={c === 'bin_iin' ? 'numeric' : undefined}
                className="font-mono"
                value={form[c]}
                error={f[c]}
                hint={c === 'bin_iin' && mainCode !== c ? t('parties.binHint') : undefined}
                onChange={(e) => { set(c, e.target.value) }}
              />
              {c === mainCode ? (
                <p className="mt-1 text-xs text-muted">{t('parties.mainCode')}</p>
              ) : (
                <button type="button" className="mt-1 text-xs text-brand-700 hover:underline dark:text-brand-300" onClick={() => { set('main_code', c) }}>{t('parties.makeMainCode')}</button>
              )}
            </div>
          ))}
        </div>
        <AddChips className="mt-3" items={codeChips} onAdd={optional.open} />
      </section>

      <section>
        <SectionTitle>{t('parties.sectionTerms')}</SectionTitle>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {optional.isShown('credit_limit') ? <TextField label={t('parties.creditLimit')} inputMode="decimal" value={form.credit_limit} error={f.credit_limit} hint={kind === 'clients' ? t('parties.creditHint') : undefined} onChange={(e) => { set('credit_limit', e.target.value) }} /> : null}
          {optional.isShown('payment_delay_days') ? <TextField label={t('parties.paymentDelay')} inputMode="numeric" value={form.payment_delay_days} error={f.payment_delay_days} onChange={(e) => { set('payment_delay_days', e.target.value) }} /> : null}
          {optional.isShown('payment_delay_condition') && delay.allowed ? (
            <Select label={t('parties.delayCondition')} value={form.payment_delay_condition} placeholder={t('common.none')} options={selectableValues(delay.all, party.payment_delay_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={f.payment_delay_condition} onChange={(v) => { set('payment_delay_condition', v) }} />
          ) : null}
          {optional.isShown('invoice_email') ? <TextField label={t('parties.invoiceEmail')} type="email" value={form.invoice_email} error={f.invoice_email} onChange={(e) => { set('invoice_email', e.target.value) }} /> : null}
          {optional.isShown('payment_terms') ? <TextField fieldClassName="sm:col-span-2 lg:col-span-3" label={t('parties.paymentTerms')} value={form.payment_terms} error={f.payment_terms} onChange={(e) => { set('payment_terms', e.target.value) }} /> : null}
        </div>
        <AddChips className="mt-3" items={termChips} onAdd={optional.open} />
        <div className="mt-3">
          <Checkbox label={t('parties.workAllowed')} checked={form.work_allowed} onChange={(e) => { set('work_allowed', e.target.checked) }} />
          <p className="ml-11 text-xs text-muted">{t(kind === 'clients' ? 'parties.workAllowedHintClient' : 'parties.workAllowedHintCarrier')}</p>
        </div>
        <div className="mt-3">
          <TextArea label={t('parties.notes')} value={form.notes} error={f.notes} onChange={(e) => { set('notes', e.target.value) }} />
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="text-xs text-muted">
          {t('parties.createdFooter', { date: date(party.created_at) })}
          {kind === 'clients' ? ` · ${t('parties.ordersFooter', { count: (party as { orders_count?: number }).orders_count ?? 0 })}` : ''}
        </p>
        {footer}
      </div>
    </div>
  )
}
