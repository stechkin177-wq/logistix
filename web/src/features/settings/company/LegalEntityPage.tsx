import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Landmark, Plus, TriangleAlert } from '../../../shared/ui/icons'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { BankAccountsPanel } from '../../contracts/BankAccountsPanel'
import { LegalEntityImages } from './LegalEntityImages'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'

/** Поля юрлица, которые правятся в форме (bank/iban/bic/kbe - зеркало счёта по умолчанию, только чтение). */
const FIELDS = [
  'name', 'full_name', 'bin', 'vat_certificate', 'payment_code',
  'country', 'city', 'address', 'postal_code', 'phone', 'fax', 'email', 'website',
  'mail_country', 'mail_city', 'mail_address', 'mail_postal_code', 'mail_phone', 'mail_email',
  'signer_name', 'signer_position', 'signer_genitive',
  'inn', 'kpp', 'okpo', 'ogrn',
] as const
type Field = (typeof FIELDS)[number]
type EntityForm = Record<Field, string>

/** Чего не хватает для полного счёта и платёжки. */
export type MissingKey = 'bank' | 'bic' | 'iban' | 'kbe' | 'payment_code'

export interface LegalEntity extends EntityForm {
  id: number
  bank: string
  iban: string
  bic: string
  kbe: string
  currency: string
  is_default: boolean
  missing: MissingKey[]
}

export const LEGAL_ENTITY_KEY = ['company', 'legal-entity']
const LIST_KEY = [...LEGAL_ENTITY_KEY, 'list']
const BASE = '/company/legal-entities/'

const emptyForm = (): EntityForm => Object.fromEntries(FIELDS.map((f) => [f, ''])) as EntityForm

function validate(form: EntityForm, t: (key: string) => string): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!form.name) errors.name = t('errors.requiredField')
  if (form.bin && !/^\d{12}$/.test(form.bin)) errors.bin = t('legalEntity.binInvalid')
  if (form.payment_code && !/^\d{3}$/.test(form.payment_code)) errors.payment_code = t('legalEntity.paymentCodeInvalid')
  for (const f of ['email', 'mail_email'] as const) {
    if (form[f] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form[f])) errors[f] = t('legalEntity.emailInvalid')
  }
  return errors
}

function EntityDialog({ entity, onClose }: { entity: LegalEntity | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const canSave = useCanWrite('company.update')
  const [form, setForm] = useState<EntityForm>(() => (entity ? (Object.fromEntries(FIELDS.map((f) => [f, entity[f]])) as EntityForm) : emptyForm()))
  const [isDefault, setIsDefault] = useState(entity?.is_default ?? false)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const save = useMutation({
    mutationFn: (body: EntityForm & { is_default?: boolean }) =>
      entity ? api.patch<LegalEntity>(`${BASE}${entity.id}/`, body) : api.post<LegalEntity>(BASE, body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: LEGAL_ENTITY_KEY })
      pushToast('success', t('legalEntity.saved'))
      onClose()
    },
    onError: (error) => { setErrors(serverErrors(error, t, (p) => p === 'is_default' || (FIELDS as readonly string[]).includes(p))) },
  })
  const submit = () => {
    const body = Object.fromEntries(FIELDS.map((f) => [f, form[f].trim()])) as EntityForm
    const local = validate(body, t)
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate({ ...body, ...(isDefault !== (entity?.is_default ?? false) ? { is_default: isDefault } : {}) })
  }
  const f = (name: Field, extra: { required?: boolean; hint?: string; type?: string; inputMode?: 'numeric' | 'email' | 'tel'; maxLength?: number; label?: string } = {}) => {
    const { label, ...rest } = extra
    return (
      <TextField
        label={label ?? t(`legalEntity.${name}`)}
        value={form[name]}
        disabled={!canSave}
        error={errors.fields[name]}
        onChange={(e) => { setForm((s) => ({ ...s, [name]: e.target.value })) }}
        {...rest}
      />
    )
  }
  const grid = 'grid grid-cols-1 gap-2 sm:grid-cols-2'
  return (
    <Dialog
      open
      title={entity ? t('legalEntity.editTitle') : t('legalEntity.newTitle')}
      width="max-w-3xl"
      busy={save.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission="company.update" variant="primary" onClick={submit} disabled={save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form ref={ref} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (canSave) submit() }}>
        <FormBanner message={errors.banner} />
        <div className={grid}>
          {f('name', { required: true })}
          {f('bin', { hint: t('legalEntity.binHint'), inputMode: 'numeric', maxLength: 12 })}
          <div className="sm:col-span-2">{f('full_name', { hint: t('legalEntity.fullNameHint') })}</div>
          {f('vat_certificate')}
          {f('payment_code', { hint: t('legalEntity.paymentCodeHint'), inputMode: 'numeric', maxLength: 3 })}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('legalEntity.legalAddress')}</legend>
          <div className={grid}>
            {f('country')}
            {f('city', { hint: t('legalEntity.cityHint') })}
            <div className="sm:col-span-2">{f('address')}</div>
            {f('postal_code', { maxLength: 16 })}
            {f('phone', { type: 'tel', inputMode: 'tel' })}
            {f('fax', { inputMode: 'tel' })}
            {f('email', { type: 'email', inputMode: 'email' })}
            <div className="sm:col-span-2">{f('website')}</div>
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('legalEntity.mailAddress')}</legend>
          <p className="text-xs text-muted">{t('legalEntity.mailHint')}</p>
          <div className={grid}>
            {f('mail_country', { label: t('legalEntity.country') })}
            {f('mail_city', { label: t('legalEntity.cityShort') })}
            <div className="sm:col-span-2">{f('mail_address', { label: t('legalEntity.addressShort') })}</div>
            {f('mail_postal_code', { label: t('legalEntity.postal_code'), maxLength: 16 })}
            {f('mail_phone', { label: t('legalEntity.phone'), type: 'tel', inputMode: 'tel' })}
            <div className="sm:col-span-2">{f('mail_email', { label: t('legalEntity.email'), type: 'email', inputMode: 'email' })}</div>
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('legalEntity.signer')}</legend>
          <p className="text-xs text-muted">{t('legalEntity.signerHint')}</p>
          <div className={grid}>
            {f('signer_name', { hint: t('legalEntity.signerNameHint') })}
            {f('signer_position')}
            <div className="sm:col-span-2">{f('signer_genitive', { hint: t('legalEntity.signerGenitiveHint') })}</div>
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('legalEntity.other')}</legend>
          <div className={`${grid} sm:grid-cols-4`}>
            {f('inn')}
            {f('kpp')}
            {f('okpo')}
            {f('ogrn')}
          </div>
        </fieldset>

        <Checkbox
          label={`${t('legalEntity.isDefault')} — ${t('legalEntity.isDefaultHint')}`}
          checked={isDefault}
          disabled={!canSave || entity?.is_default === true}
          onChange={(e) => { setIsDefault(e.target.checked) }}
        />

      </form>
      <div className="mt-4">
        {entity ? (
          <div className="space-y-1">
            <p className="text-xs text-muted">{t('legalEntity.accountsHint')}</p>
            <BankAccountsPanel owner={{ kind: 'legal_entity', id: entity.id }} />
          </div>
        ) : <Banner kind="info">{t('legalEntity.accountsAfterSave')}</Banner>}
      </div>
      <div className="mt-4">
        {entity ? <LegalEntityImages entityId={entity.id} queryKey={LEGAL_ENTITY_KEY} /> : null}
      </div>
    </Dialog>
  )
}

function EntityCard({ entity, onEdit, onDelete }: { entity: LegalEntity; onEdit: () => void; onDelete: () => void }) {
  const { t } = useTranslation()
  const missing = entity.missing.map((k) => t(`legalEntity.missing.${k}`))
  return (
    <li className="space-y-2 rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{entity.name}</h2>
            {entity.is_default ? <Badge tone="success">{t('legalEntity.defaultBadge')}</Badge> : null}
          </div>
          <p className="text-xs text-muted">
            {[entity.bin && `${t('legalEntity.bin')} ${entity.bin}`, entity.city, entity.signer_name].filter(Boolean).join(' · ')}
          </p>
          {entity.iban ? <p className="mt-0.5 text-xs tabular-nums text-muted">{[entity.bank, entity.iban].filter(Boolean).join(' · ')}</p> : null}
        </div>
        <span className="flex items-center gap-1">
          <EditButton permission="company.update" label={t('common.edit')} onClick={onEdit} />
          {!entity.is_default ? <DeleteButton permission="company.update" label={t('legalEntity.deleteNamed', { name: entity.name })} onClick={onDelete} /> : null}
        </span>
      </div>
      {missing.length > 0 ? (
        <div role="status" className="flex items-start gap-2 rounded-card bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div>
            <p className="font-medium">{t('legalEntity.incomplete')}</p>
            <p>{t('legalEntity.missingList', { list: missing.join(', ') })}</p>
          </div>
        </div>
      ) : null}
    </li>
  )
}

/** Реквизиты компании: юрлица (для шапки, реквизитов и подписей документов) и их банковские счета. */
export function LegalEntityPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const query = useQuery({ queryKey: LIST_KEY, queryFn: ({ signal }) => api.get<LegalEntity[]>(BASE, undefined, { signal }) })
  const [editor, setEditor] = useState<{ entity: LegalEntity | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<LegalEntity | null>(null)
  const remove = useMutation({
    meta: { toast: 'toasts.settings.legalEntityDeleted' },
    mutationFn: (id: number) => api.delete(`${BASE}${id}/`),
    onSuccess: async () => {
      setToDelete(null)
      await qc.invalidateQueries({ queryKey: LEGAL_ENTITY_KEY })
    },
  })
  const rows = query.data
  return (
    <div className="space-y-3">
      <PageHeader
        icon={Landmark}
        title={t('nav.legalEntity')}
        hint="legalEntity"
        actions={<WriteButton permission="company.update" variant="primary" icon={Plus} onClick={() => { setEditor({ entity: null, nonce: Date.now() }) }}>{t('legalEntity.add')}</WriteButton>}
      />
      <p className="text-xs text-muted">{t('legalEntity.mainHint')}</p>
      {query.isError ? (
        <>
          <Banner kind="error">{errorMessage(query.error, t)}</Banner>
          <Button onClick={() => void query.refetch()}>{t('table.retry')}</Button>
        </>
      ) : rows ? (
        rows.length === 0 ? (
          <EmptyState icon={Landmark} title={t('legalEntity.empty')} hint={t('legalEntity.emptyHint')} />
        ) : (
          <ul className="space-y-2">
            {rows.map((e) => (
              <EntityCard key={e.id} entity={e} onEdit={() => { setEditor({ entity: e, nonce: Date.now() }) }} onDelete={() => { setToDelete(e) }} />
            ))}
          </ul>
        )
      ) : <Spinner label={t('table.loading')} />}
      {editor ? <EntityDialog key={editor.nonce} entity={editor.entity} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('legalEntity.deleteTitle')}
        message={t('legalEntity.deleteMessage', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </div>
  )
}
