import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCanWrite } from '../../shared/auth/useCanWrite'
import { useSession } from '../../shared/auth/useSession'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../shared/forms/useFocusInvalid'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Button } from '../../shared/ui/Button'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { FormBanner } from '../../shared/ui/FormBanner'
import { Select } from '../../shared/ui/Select'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { IssueDocumentButton } from '../documents/IssueDocumentButton'
import { TypedDocumentForm, documentSummary } from '../doctypes/TypedDocumentForm'
import { DriverAccess } from './DriverAccess'
import { useAddDriverDocument, useDeleteDriverDocument, useSaveDriver } from './hooks'
import { DRIVER_STATUSES, type Driver, type DriverStatus } from './types'
import { DeleteButton } from '../../shared/ui/IconButton'

const IIN_RE = /^\d{12}$/

interface FormState {
  full_name: string
  phone: string
  iin: string
  license_number: string
  license_categories: string
  license_expires: string
  status: DriverStatus
  notes: string
  report_block_off: boolean
}

const initial = (d: Driver | null): FormState => ({
  full_name: d?.full_name ?? '',
  phone: d?.phone ?? '',
  iin: d?.iin ?? '',
  license_number: d?.license_number ?? '',
  license_categories: d?.license_categories ?? '',
  license_expires: d?.license_expires ?? '',
  status: d?.status ?? 'active',
  notes: d?.notes ?? '',
  report_block_off: d?.report_block_off ?? false,
})

const KNOWN = /^(full_name|phone|iin|license_number|license_categories|license_expires|status|notes|report_block_off)$/

/** Карточка водителя: основное, документы водителя и справка (через общую систему документов). */
export function DriverDrawer({ driver, onClose, onDelete }: { driver: Driver | null; onClose: () => void; onDelete?: () => void }) {
  return <DriverEditor driver={driver} onClose={onClose} onDelete={onDelete} />
}

/**
 * Форма водителя. В окне (по умолчанию) - форма, доступ в приложение и документы, кнопки внизу окна.
 * На странице водителя (inline) - без окна: part="form" - форма и доступ, part="documents" - документы.
 */
export function DriverEditor({ driver, onClose, onDelete, inline = false, part = 'all' }: { driver: Driver | null; onClose: () => void; onDelete?: () => void; inline?: boolean; part?: 'all' | 'form' | 'documents' }) {
  const { t } = useTranslation()
  const [form, setForm] = useState(() => initial(driver))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const formRef = useRef<HTMLFormElement>(null)
  const save = useSaveDriver()
  const { session } = useSession()
  const editing = driver !== null
  const permission = editing ? 'drivers.update' : 'drivers.create'
  const canSave = useCanWrite(permission)
  useFocusInvalid(formRef, errors)
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => { setForm((f) => ({ ...f, [key]: value })) }

  const submit = () => {
    const local: Record<string, string> = {}
    if (!form.full_name.trim()) local.full_name = t('errors.requiredField')
    if (form.iin.trim() && !IIN_RE.test(form.iin.trim())) local.iin = t('drivers.iinHint')
    if (Object.keys(local).length > 0) { setErrors({ fields: local, banner: undefined }); return }
    setErrors(NO_ERRORS)
    save.mutate(
      {
        id: driver?.id ?? null,
        body: {
          ...form,
          full_name: form.full_name.trim(),
          iin: form.iin.trim(),
          license_expires: form.license_expires || null,
        },
      },
      // на странице водителя после сохранения остаёмся на ней; в окне - закрываем его
      { onSuccess: inline ? undefined : onClose, onError: (e) => { setErrors(serverErrors(e, t, (p) => KNOWN.test(p))) } },
    )
  }

  const f = errors.fields
  const buttons = (
    <>
      {driver && onDelete ? <DeleteButton permission="drivers.delete" label={t('common.delete')} onClick={onDelete} className="mr-auto" /> : null}
      {inline ? null : <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>}
      <WriteButton permission={permission} variant="primary" onClick={submit} disabled={save.isPending || !canSave}>
        {save.isPending ? t('common.saving') : t('common.save')}
      </WriteButton>
    </>
  )
  const formPart = (
    <>
      <form ref={formRef} className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <FormBanner message={errors.banner} />
        <div className={`grid gap-3 ${inline ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-2'}`}>
          <TextField fieldClassName={inline ? 'col-span-2' : 'col-span-2'} label={t('drivers.fullName')} required value={form.full_name} error={f.full_name} onChange={(e) => { set('full_name', e.target.value) }} />
          <TextField label={t('drivers.phone')} value={form.phone} error={f.phone} onChange={(e) => { set('phone', e.target.value) }} />
          <TextField label={t('drivers.iin')} inputMode="numeric" value={form.iin} error={f.iin} onChange={(e) => { set('iin', e.target.value) }} />
          <TextField label={t('drivers.licenseNumber')} value={form.license_number} error={f.license_number} onChange={(e) => { set('license_number', e.target.value) }} />
          <TextField label={t('drivers.licenseCategories')} value={form.license_categories} error={f.license_categories} onChange={(e) => { set('license_categories', e.target.value) }} />
          <DateInput label={t('drivers.licenseExpires')} value={form.license_expires} error={f.license_expires} onChange={(v) => { set('license_expires', v) }} />
          <Select
            label={t('common.status')}
            value={form.status}
            options={DRIVER_STATUSES.map((s) => ({ value: s, label: t(`drivers.status.${s}`) }))}
            onChange={(v) => { set('status', v as DriverStatus) }}
          />
          <TextArea fieldClassName={inline ? 'col-span-2 md:col-span-4' : 'col-span-2'} label={t('common.comment')} value={form.notes} error={f.notes} onChange={(e) => { set('notes', e.target.value) }} />
          <div className={inline ? 'col-span-2 md:col-span-4' : 'col-span-2'}>
            <Checkbox label={t('drivers.reportBlockOff')} checked={form.report_block_off} onChange={(e) => { set('report_block_off', e.target.checked) }} />
            <p className="mt-0.5 text-xs text-muted">{t('drivers.reportBlockOffHint')}</p>
          </div>
        </div>
      </form>
      {driver && session?.modules.includes('driver_app') ? <DriverAccess driver={driver} /> : null}
    </>
  )
  const documentsPart = driver ? (
    <>
      <div className="mt-4 flex items-center justify-between first:mt-0">
        <h3 className="text-sm font-semibold">{t('drivers.documents')}</h3>
        <IssueDocumentButton
          kind="letter"
          module="drivers"
          source={{ subject_type: 'drivers.driver', subject_id: driver.id }}
          label={t('drivers.issueCertificate')}
        />
      </div>
      <DocumentsBlock driver={driver} />
    </>
  ) : null
  if (inline) {
    return (
      <section className="rounded-card border border-line bg-surface p-4 shadow-card">
        {part === 'documents' ? documentsPart : formPart}
        {part !== 'documents' ? <div className="mt-4 flex flex-wrap items-center justify-end gap-2">{buttons}</div> : null}
      </section>
    )
  }
  return (
    <Dialog fullOnMobile width="max-w-xl"
      open
      title={editing ? t('drivers.edit') : t('drivers.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={buttons}
    >
      {formPart}
      {documentsPart}
    </Dialog>
  )
}

function DocumentsBlock({ driver }: { driver: Driver }) {
  const { t } = useTranslation()
  const add = useAddDriverDocument()
  const remove = useDeleteDriverDocument()

  return (
    <div className="mt-2 space-y-2">
      {driver.documents.length === 0 ? <p className="text-sm text-muted">{t('drivers.noDocuments')}</p> : null}
      <ul className="divide-y divide-slate-200 text-sm">
        {driver.documents.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-2 py-1.5">
            <span>{documentSummary(d, t(`drivers.docKind.${d.kind}`), t('drivers.until'))}</span>
            <DeleteButton permission="drivers.update" label={t('drivers.deleteDocument')} onClick={() => { remove.mutate(d.id) }} />
          </li>
        ))}
      </ul>
      <TypedDocumentForm subject="driver" issuedKey="issued_at" permission="drivers.update" owner={{ driver: driver.id }} create={add} addLabel={t('drivers.addDocument')} />
    </div>
  )
}
