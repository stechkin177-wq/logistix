import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Landmark } from '../../../shared/ui/icons'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { BankAccountsPanel } from '../../contracts/BankAccountsPanel'

/** Поля юрлица, которые правятся на странице (bank/iban - зеркало счёта по умолчанию, только чтение). */
const FIELDS = ['name', 'bin', 'address', 'city', 'phone', 'email', 'signer_name', 'signer_position', 'payment_code'] as const
type Field = (typeof FIELDS)[number]
type EntityForm = Record<Field, string>
const LABEL_KEYS: Record<Field, string> = {
  name: 'legalEntity.name', bin: 'legalEntity.bin', address: 'legalEntity.address', city: 'legalEntity.city', phone: 'legalEntity.phone',
  email: 'legalEntity.email', signer_name: 'legalEntity.signerName', signer_position: 'legalEntity.signerPosition', payment_code: 'legalEntity.paymentCode',
}

export interface LegalEntity extends EntityForm {
  /** null - у компании ещё нет юрлица: первое сохранение создаёт его. */
  id: number | null
  bank: string
  iban: string
}

export const LEGAL_ENTITY_KEY = ['company', 'legal-entity']

function validate(form: EntityForm, t: (key: string) => string): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!form.name) errors.name = t('errors.requiredField')
  if (form.bin && !/^\d{12}$/.test(form.bin)) errors.bin = t('legalEntity.binInvalid')
  if (form.payment_code && !/^\d{3}$/.test(form.payment_code)) errors.payment_code = t('legalEntity.paymentCodeInvalid')
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.email = t('legalEntity.emailInvalid')
  return errors
}

function LegalEntityForm({ entity }: { entity: LegalEntity }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const canSave = useCanWrite('company.update')
  const [form, setForm] = useState<EntityForm>(() => Object.fromEntries(FIELDS.map((f) => [f, entity[f]])) as EntityForm)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const save = useMutation({
    mutationFn: (body: EntityForm) => api.patch<LegalEntity>('/company/legal-entity/', body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: LEGAL_ENTITY_KEY })
      pushToast('info', t('legalEntity.saved'))
    },
    onError: (error) => { setErrors(serverErrors(error, t, (p) => (FIELDS as readonly string[]).includes(p))) },
  })
  const submit = () => {
    const body = Object.fromEntries(FIELDS.map((f) => [f, form[f].trim()])) as EntityForm
    const local = validate(body, t)
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate(body)
  }
  const field = (name: Field, extra: { required?: boolean; hint?: string; type?: string; inputMode?: 'numeric' | 'email' | 'tel'; maxLength?: number } = {}) => (
    <TextField
      label={t(LABEL_KEYS[name])}
      value={form[name]}
      disabled={!canSave}
      error={errors.fields[name]}
      onChange={(e) => { setForm((s) => ({ ...s, [name]: e.target.value })) }}
      {...extra}
    />
  )
  return (
    <form ref={ref} noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSave) submit() }}>
      <FormBanner message={errors.banner} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="sm:col-span-2">{field('name', { required: true })}</div>
        {field('bin', { hint: t('legalEntity.binHint'), inputMode: 'numeric', maxLength: 12 })}
        {field('city', { hint: t('legalEntity.cityHint') })}
        <div className="sm:col-span-2">{field('address')}</div>
        {field('phone', { type: 'tel', inputMode: 'tel' })}
        {field('email', { type: 'email', inputMode: 'email' })}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('legalEntity.signer')}</legend>
        <p className="text-xs text-muted">{t('legalEntity.signerHint')}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {field('signer_name')}
          {field('signer_position')}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {field('payment_code', { hint: t('legalEntity.paymentCodeHint'), inputMode: 'numeric', maxLength: 3 })}
      </div>
      <div className="flex justify-end">
        <WriteButton permission="company.update" variant="primary" type="submit" disabled={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</WriteButton>
      </div>
    </form>
  )
}

/** Реквизиты компании: юрлицо по умолчанию (для шапки, реквизитов и подписей документов) и его банковские счета. */
export function LegalEntityPage() {
  const { t } = useTranslation()
  const query = useQuery({ queryKey: LEGAL_ENTITY_KEY, queryFn: ({ signal }) => api.get<LegalEntity>('/company/legal-entity/', undefined, { signal }) })
  const entity = query.data
  return (
    <div className="space-y-3">
      <PageHeader icon={Landmark} title={t('nav.legalEntity')} hint="legalEntity" />
      <section aria-labelledby="legal-entity-main" className="space-y-2 rounded-card border border-line bg-surface p-4 shadow-card">
        <div>
          <h2 id="legal-entity-main" className="text-sm font-semibold">{t('legalEntity.main')}</h2>
          <p className="mt-0.5 text-xs text-muted">{t('legalEntity.mainHint')}</p>
        </div>
        {query.isError ? (
          <>
            <Banner kind="error">{errorMessage(query.error, t)}</Banner>
            <Button onClick={() => void query.refetch()}>{t('table.retry')}</Button>
          </>
        ) : entity ? <LegalEntityForm key={entity.id ?? 'new'} entity={entity} /> : <Spinner label={t('table.loading')} />}
      </section>
      {entity ? (
        entity.id === null ? (
          <Banner kind="info">{t('legalEntity.noEntity')}</Banner>
        ) : (
          <div className="space-y-1">
            <p className="text-xs text-muted">{t('legalEntity.accountsHint')}</p>
            <BankAccountsPanel owner={{ kind: 'legal_entity', id: entity.id }} />
          </div>
        )
      ) : null}
    </div>
  )
}
