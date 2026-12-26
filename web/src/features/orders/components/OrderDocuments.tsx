import { localDate } from '../../../shared/format/today'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { safeFilename } from '../../../shared/api/filename'
import { saveBlob } from '../../../shared/api/saveBlob'
import { useSession } from '../../../shared/auth/useSession'
import { useFormat } from '../../../shared/format/useFormat'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DateInput } from '../../../shared/ui/DateInput'
import { DateTime } from '../../../shared/ui/DateTime'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Copy, Download, Eye, FilePenLine, FileText, Mail, Pencil, Plus, RefreshCw, Trash2 } from '../../../shared/ui/icons'
import { IconButton, WriteIconButton } from '../../../shared/ui/IconButton'
import { Select } from '../../../shared/ui/Select'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { MenuItem, PreviewDialog, RowMenu } from '../../contracts/ContractsPanel'
import { listTemplates } from '../../documents/api'
import { DocumentEditorDialog } from '../../documents/DocumentPage'
import { downloadIssuedPdf } from '../../documents/download'
import { useCapabilities } from '../../documents/hooks'
import type { DocumentKind } from '../../documents/types'
import { ComposeMailDialog } from '../../mail/ComposeMailDialog'
import { useDocumentSends, useMailStatus } from '../../mail/hooks'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'
import {
  downloadOrderDocumentFile, useCurrencyCheck, useDeleteOrderDocument, useOrderDocuments, useRegenerateOrderDocument, useSaveOrderDocument,
  type OrderDocument,
} from '../documentsApi'
import { useCurrencies, useTripsOfOrder } from '../hooks'
import type { Order } from '../types'

/** Виды шаблонов, из которых документ собирается по данным заказа (остальные нужны другим разделам). */
const ORDER_KINDS: readonly DocumentKind[] = ['contract', 'order_request', 'carrier_order', 'act', 'invoice_print', 'cmr', 'letter']

type Origin = 'template' | 'file'

interface FormState {
  origin: Origin
  doc_type: string
  template: string
  trip: string
  currency: string
  number: string
  date: string
  status: string
  title: string
  is_default: boolean
  valid_until: string
  comment: string
}

const today = () => localDate()

const emptyForm = (): FormState => ({
  origin: 'template', doc_type: '', template: '', trip: '', currency: '', number: '', date: today(), status: '',
  title: '', is_default: false, valid_until: '', comment: '',
})

function fromDocument(doc: OrderDocument): FormState {
  return {
    origin: doc.document !== null ? 'template' : 'file',
    doc_type: doc.doc_type !== null ? String(doc.doc_type) : '',
    template: doc.template !== null ? String(doc.template) : '',
    trip: doc.trip !== null ? String(doc.trip) : '',
    currency: doc.currency,
    number: doc.number,
    date: doc.date,
    status: doc.status !== null ? String(doc.status) : '',
    title: doc.title,
    is_default: doc.is_default,
    valid_until: doc.valid_until ?? '',
    comment: doc.comment,
  }
}

function OriginRadio({ origin, onChange }: { origin: Origin; onChange: (value: Origin) => void }) {
  const { t } = useTranslation()
  return (
    <fieldset>
      <legend className={`${LABEL_CLASS} mb-1`}>{t('orders.docs.type')}<span aria-hidden="true" className="text-red-600"> *</span></legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1" role="radiogroup" aria-label={t('orders.docs.type')}>
        {(['template', 'file'] as const).map((value) => (
          <label key={value} className="flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input type="radio" name="order-doc-origin" value={value} checked={origin === value} onChange={() => { onChange(value) }} className="size-4 accent-brand-600" />
            {value === 'template' ? t('orders.docs.typeTemplate') : t('orders.docs.typeFile')}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function DocumentDialog({ order, doc, onClose }: { order: Order; doc: OrderDocument | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const save = useSaveOrderDocument(order.id)
  const kinds = useHandbookValues('party_document_kind')
  const statuses = useHandbookValues('document_status')
  const currencies = useHandbookValues('currency')
  const trips = useTripsOfOrder(order, hasPermission('trips.view'))
  const { codeOf } = useCurrencies()
  const codeOfOrder = codeOf(order.currency)
  const templates = useQuery({
    queryKey: ['documents', 'templates', 'order-docs'],
    queryFn: ({ signal }) => listTemplates(signal),
    select: (rows) => rows.filter((x) => ORDER_KINDS.includes(x.kind)),
    staleTime: 60_000,
    enabled: doc === null,
  })
  const [form, setForm] = useState<FormState>(doc ? fromDocument(doc) : emptyForm())
  const [file, setFile] = useState<File | null>(null)
  const [limited, setLimited] = useState(Boolean(doc?.valid_until))
  const [local, setLocal] = useState<Record<string, string>>({})
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => { setForm((f) => ({ ...f, [key]: value })) }
  const editing = doc !== null
  // как в TransPRO: новый документ по умолчанию «Черновик» (первое начальное значение справочника)
  const draftStatus = statuses.all.find((v) => v.is_initial && v.is_active)
  const statusValue = form.status || (!editing && draftStatus ? String(draftStatus.id) : '')
  const fromTemplate = form.origin === 'template'
  const idOpts = (all: typeof kinds.all, current: string) => selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: v.name }))
  const currencyCodes = [...new Set([...selectableValues(currencies.all, null).map((v) => v.code).filter(Boolean), ...(form.currency ? [form.currency] : [])])]
  const names = templates.data ?? []
  const templateLabel = (x: (typeof names)[number]) => (names.filter((y) => y.name === x.name).length > 1 ? `${x.name} (${x.language})` : x.name)
  const serverField = (name: string): string | undefined => {
    const fields = (save.error as { fields?: Record<string, string[] | string> } | null)?.fields
    const value = fields?.[name]
    return Array.isArray(value) ? value[0] : value
  }
  const currencyCheck = useCurrencyCheck(order.id, form.currency, form.trip, fromTemplate)
  const currencyWarnings = (() => {
    const data = currencyCheck.data
    if (!data || data.currency !== form.currency) return []
    const out: string[] = []
    if (data.missing.length > 0) {
      const who = data.missing.map((m) => t(`orders.docs.party${m.role === 'company' ? 'Company' : m.role === 'client' ? 'Client' : 'Carrier'}`, { name: m.name })).join(', ')
      out.push(t('orders.docs.currencyNoAccount', { currency: form.currency, who }))
    }
    if (data.rate_missing) out.push(t('orders.docs.currencyNoRate', { from: codeOfOrder, to: form.currency }))
    return out
  })()
  const knownFields = ['number', 'template', 'file', 'valid_until', 'currency']

  const submit = () => {
    const errors: Record<string, string> = {}
    if (!editing && fromTemplate && !form.template) errors.template = t('errors.requiredField')
    if (!editing && !fromTemplate && !file) errors.file = t('errors.requiredField')
    if (form.valid_until && form.date && form.valid_until < form.date) errors.valid_until = t('orders.docs.untilBeforeDate')
    setLocal(errors)
    if (Object.keys(errors).length > 0) return
    save.mutate(
      {
        id: doc?.id ?? null,
        file: editing ? null : file,
        body: {
          ...(editing ? {} : { source: form.origin, template: fromTemplate ? Number(form.template) : null, trip: fromTemplate && form.trip ? Number(form.trip) : null }),
          ...(editing && doc.document !== null ? { trip: form.trip ? Number(form.trip) : null } : {}),
          ...(!fromTemplate || (editing && doc.document === null) ? { doc_type: form.doc_type ? Number(form.doc_type) : null } : {}),
          status: statusValue ? Number(statusValue) : null,
          number: form.number.trim(),
          date: form.date,
          valid_until: limited && form.valid_until ? form.valid_until : null,
          title: form.title.trim(),
          comment: form.comment,
          currency: form.currency,
          is_default: form.is_default,
        },
      },
      {
        onSuccess: () => {
          pushToast('success', editing ? t('orders.docs.saved') : t('orders.docs.created'))
          onClose()
        },
      },
    )
  }
  const tripOptions = (trips.data ?? []).map((x) => ({ value: String(x.id), label: x.carrier_name ? `${x.number} — ${x.carrier_name}` : x.number }))
  const needsTrip = fromTemplate && !editing && names.find((x) => String(x.id) === form.template)?.kind !== undefined && ['carrier_order', 'cmr'].includes(names.find((x) => String(x.id) === form.template)?.kind ?? '')

  return (
    <Dialog
      open
      title={editing ? t('orders.docs.attributes') : t('orders.docs.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={editing ? 'documents.update' : 'documents.create'} variant="primary" onClick={submit} disabled={save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {save.isError && !knownFields.some((name) => serverField(name)) ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        {!editing ? <OriginRadio origin={form.origin} onChange={(v) => { set('origin', v) }} /> : null}
        {!editing && fromTemplate ? (
          <Select
            label={t('orders.docs.template')}
            required
            value={form.template}
            placeholder={t('orders.docs.chooseValue')}
            options={names.map((x) => ({ value: String(x.id), label: templateLabel(x) }))}
            error={local.template ?? serverField('template')}
            hint={templates.data === undefined && !templates.isPending ? t('orders.docs.templatesUnavailable') : undefined}
            onChange={(v) => { set('template', v) }}
          />
        ) : null}
        {fromTemplate && (!editing || doc.document !== null) ? (
          <Select
            label={t('orders.docs.trips')}
            value={form.trip}
            placeholder={t('orders.docs.wholeOrder')}
            options={tripOptions}
            hint={editing ? t('orders.docs.tripsChangeHint') : needsTrip ? t('orders.docs.tripsNeeded') : t('orders.docs.tripsHint')}
            onChange={(v) => { set('trip', v) }}
          />
        ) : null}
        {editing && doc.document !== null ? (
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className={LABEL_CLASS}>{t('orders.docs.template')}</dt><dd className="mt-1">{doc.template_name ?? '—'}</dd></div>
            <div><dt className={LABEL_CLASS}>{t('orders.docs.kindLabel')}</dt><dd className="mt-1">{doc.document_kind ? t(`documents.kind.${doc.document_kind}`) : '—'}</dd></div>
          </dl>
        ) : null}
        {!fromTemplate ? (
          <Select
            label={t('orders.docs.kindLabel')}
            value={form.doc_type}
            placeholder={t('common.none')}
            options={idOpts(kinds.all, form.doc_type)}
            hint={t('orders.docs.kindHint')}
            onChange={(v) => { set('doc_type', v) }}
          />
        ) : null}
        {fromTemplate && currencyCodes.length > 0 ? (
          <Select label={t('contracts.currency')} value={form.currency} placeholder={t('contracts.currencyAny')} hint={editing && doc.document !== null ? t('orders.docs.currencyChangeHint') : t('contracts.currencyHint')} options={currencyCodes.map((c) => ({ value: c, label: c }))} error={serverField('currency')} onChange={(v) => { set('currency', v) }} />
        ) : null}
        {fromTemplate && currencyWarnings.length > 0 ? (
          <Banner kind="warning">
            {currencyWarnings.map((text) => <p key={text}>{text}</p>)}
          </Banner>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TextField label={t('contracts.number')} value={form.number} error={serverField('number')} onChange={(e) => { set('number', e.target.value) }} />
          <DateInput label={t('contracts.date')} value={form.date} onChange={(v) => { set('date', v) }} />
          <Select label={t('contracts.status')} value={statusValue} placeholder={t('common.none')} options={idOpts(statuses.all, statusValue)} onChange={(v) => { set('status', v) }} />
        </div>
        <TextField label={t('orders.docs.titleLabel')} value={form.title} onChange={(e) => { set('title', e.target.value) }} />
        <div>
          <Checkbox label={t('contracts.isDefault')} checked={form.is_default} onChange={(e) => { set('is_default', e.target.checked) }} />
          <p className="ml-11 text-xs text-muted">{t('contracts.isDefaultHint')}</p>
        </div>
        <div>
          <Checkbox label={t('contracts.validUntil')} checked={limited} onChange={(e) => { setLimited(e.target.checked); if (!e.target.checked) set('valid_until', '') }} />
          {limited ? <div className="mt-2 max-w-48"><DateInput label={t('contracts.validUntil')} hideLabel value={form.valid_until} error={local.valid_until ?? serverField('valid_until')} onChange={(v) => { set('valid_until', v) }} /></div> : null}
        </div>
        <TextArea label={t('common.comment')} value={form.comment} onChange={(e) => { set('comment', e.target.value) }} />
        {!editing && !fromTemplate ? (
          <div>
            <label className={`${LABEL_CLASS} mb-1`} htmlFor="order-doc-file">{t('contracts.file')}<span aria-hidden="true" className="text-red-600"> *</span></label>
            <label
              htmlFor="order-doc-file"
              className={`flex h-20 cursor-pointer items-center justify-center rounded-control border border-dashed px-3 text-center text-sm text-muted hover:bg-surface-2 ${local.file ?? serverField('file') ? 'border-red-500' : 'border-line'}`}
            >
              {file ? file.name : t('orders.docs.pickFile')}
            </label>
            <input id="order-doc-file" type="file" className="sr-only" aria-label={t('contracts.file')} onChange={(e) => { setFile(e.target.files?.[0] ?? null) }} />
            {local.file ?? serverField('file') ? <p role="alert" className="mt-1 text-xs text-red-600">{local.file ?? serverField('file')}</p> : null}
          </div>
        ) : null}
      </form>
    </Dialog>
  )
}

/**
 * Вкладка «Документы» заказа как в TransPRO: подсказка и «+ Добавить», таблица «дата, номер, вид, шаблон, название,
 * действителен, комментарий, создал, отправлен» и значки справа: скачать, просмотр, править содержимое, пересоздать по
 * шаблону, меню (ссылка, отправить письмом, изменить атрибуты, удалить). «Добавить» - окно с типом «шаблон / файл».
 */
export function OrderDocuments({ order }: { order: Order }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const { hasPermission } = useSession()
  const mail = useMailStatus()
  const caps = useCapabilities()
  const list = useOrderDocuments(order.id)
  const remove = useDeleteOrderDocument(order.id)
  const regenerate = useRegenerateOrderDocument(order.id)
  const rows = list.data?.results ?? []
  const sends = useDocumentSends(rows.flatMap((d) => (d.document !== null ? [d.document] : [])))
  const [editor, setEditor] = useState<{ doc: OrderDocument | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<OrderDocument | null>(null)
  const [preview, setPreview] = useState<OrderDocument | null>(null)
  const [toMail, setToMail] = useState<OrderDocument | null>(null)
  const [actionError, setActionError] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const openEditor = (id: number) => { setEditing(id) }
  const canCreate = hasPermission('documents.create')

  const title = (d: OrderDocument) => d.title || d.template_name || d.file_name || '—'
  const kind = (d: OrderDocument) => d.doc_type_name ?? (d.document_kind ? t(`documents.kind.${d.document_kind}`) : t(`contracts.kinds.${d.kind}`))
  const download = async (d: OrderDocument) => {
    setActionError('')
    try {
      if (d.has_file) {
        const { blob, filename } = await downloadOrderDocumentFile(d.id)
        saveBlob(blob, safeFilename(filename, d.file_name || d.number))
      } else if (d.document !== null) {
        await downloadIssuedPdf({ id: d.document, number: d.number, format: 'html' }, caps.data?.pdf_available === true)
      }
    } catch (error) {
      setActionError(errorMessage(error, t))
    }
  }
  const copyLink = (close: () => void) => {
    close()
    const url = new URL(window.location.href)
    url.searchParams.set('tab', 'documents')
    void navigator.clipboard.writeText(url.toString()).then(() => { pushToast('success', t('contracts.linkCopied')) })
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('contracts.hint')}</p>
        <WriteButton permission="documents.create" icon={Plus} onClick={() => { setEditor({ doc: null, nonce: Date.now() }) }}>{t('orders.docs.add')}</WriteButton>
      </div>
      {actionError ? <Banner kind="error">{actionError}</Banner> : null}
      {list.isPending ? <Spinner label={t('common.loading')} /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState icon={FileText} title={t('orders.docs.empty')} hint={canCreate ? t('orders.docs.emptyHint') : undefined} />
        </div>
      ) : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase text-muted">
              <tr>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('orders.docs.dateColumn')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('orders.docs.numberColumn')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('contracts.kind')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('contracts.template')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('contracts.titleColumn')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('contracts.valid')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('common.comment')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('contracts.createdBy')}</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">{t('orders.docs.sent')}</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((d) => {
                const sentAt = d.document !== null ? sends.data?.[String(d.document)] : null
                const canDownload = d.has_file || d.document !== null
                return (
                  <tr key={d.id}>
                    <td data-label={t('orders.docs.dateColumn')} className="whitespace-nowrap px-2 py-3">{date(d.date)}</td>
                    <td data-label={t('orders.docs.numberColumn')} className="whitespace-nowrap px-2 py-3 font-mono text-[13px]">{d.number}</td>
                    <td data-label={t('contracts.kind')} className="whitespace-nowrap px-2 py-3">
                      <span className="inline-flex items-center gap-1.5 text-muted">{kind(d)}</span>
                      {d.currency ? <span className="block text-xs text-muted">{d.currency}</span> : null}
                    </td>
                    <td data-label={t('contracts.template')} className="whitespace-nowrap px-2 py-3 text-muted" title={d.template_name ?? undefined}>{d.template_name ?? (d.has_file ? d.file_name : null)}</td>
                    <td data-label={t('contracts.titleColumn')} className="min-w-40 px-2 py-3">
                      {d.editable ? <button type="button" className="text-left font-medium name-link" onClick={() => { openEditor(d.document ?? 0) }}>{title(d)}</button> : <span className="font-medium">{title(d)}</span>}
                      {d.is_default ? <span className="mt-1 block"><Badge tone="info">{t('contracts.defaultBadge')}</Badge></span> : null}
                      {d.status_name ? <span className="mt-1 block text-xs text-muted">{d.status_name}</span> : null}
                    </td>
                    <td data-label={t('contracts.valid')} className="whitespace-nowrap px-2 py-3 text-muted">
                      {d.valid_until ? date(d.valid_until) : t('contracts.perpetual')}
                      {d.is_expired ? <span className="ml-2"><Badge tone="warning">{t('contracts.expired')}</Badge></span> : null}
                    </td>
                    <td data-label={t('common.comment')} className="max-w-32 px-2 py-3 text-xs text-muted">{d.comment}</td>
                    <td data-label={t('contracts.createdBy')} className="whitespace-nowrap px-2 py-3 text-muted">{d.created_by_name}</td>
                    <td data-label={t('orders.docs.sent')} className="whitespace-nowrap px-2 py-3 text-muted">{sentAt ? <DateTime value={sentAt} dateOnly /> : null}</td>
                    <td data-actions className="px-2 py-3">
                      <span className="flex items-center justify-end gap-0.5">
                        {canDownload ? <IconButton size="sm" icon={Download} label={t('contracts.download')} onClick={() => { void download(d) }} /> : null}
                        {canDownload ? <IconButton size="sm" icon={Eye} label={t('contracts.preview')} onClick={() => { setPreview(d) }} /> : null}
                        {d.editable ? <IconButton size="sm" icon={FilePenLine} label={t('orders.docs.editContent')} onClick={() => { openEditor(d.document ?? 0) }} /> : null}
                        {d.regenerable ? (
                          <WriteIconButton
                            size="sm"
                            permission="documents.update"
                            icon={RefreshCw}
                            label={t('contracts.regenerate')}
                            disabled={regenerate.isPending}
                            onClick={() => { setActionError(''); regenerate.mutate(d.id, { onSuccess: () => { pushToast('success', t('contracts.regenerated')) }, onError: (e) => { setActionError(errorMessage(e, t)) } }) }}
                          />
                        ) : null}
                        <RowMenu label={t('contracts.moreActions')}>
                          {(close) => (
                            <>
                              <MenuItem icon={Copy} onClick={() => { copyLink(close) }}>{t('contracts.copyLink')}</MenuItem>
                              {mail.allowed && d.document !== null ? <MenuItem icon={Mail} disabled={!mail.configured} onClick={() => { close(); setToMail(d) }}>{t('orders.docs.sendByMail')}</MenuItem> : null}
                              {hasPermission('documents.update') ? <MenuItem icon={Pencil} onClick={() => { close(); setEditor({ doc: d, nonce: Date.now() }) }}>{t('contracts.editAttributes')}</MenuItem> : null}
                              {hasPermission('documents.delete') ? <MenuItem icon={Trash2} danger onClick={() => { close(); setToDelete(d) }}>{t('common.delete')}</MenuItem> : null}
                            </>
                          )}
                        </RowMenu>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {editor ? <DocumentDialog key={editor.nonce} order={order} doc={editor.doc} onClose={() => { setEditor(null) }} /> : null}
      {preview ? (
        <PreviewDialog
          contract={preview}
          loadFile={downloadOrderDocumentFile}
          onClose={() => { setPreview(null) }}
          onEdit={preview.editable && hasPermission('documents.create') ? () => { const id = preview.document ?? 0; setPreview(null); openEditor(id) } : undefined}
          onDownload={preview.has_file || preview.document !== null ? () => { void download(preview) } : undefined}
        />
      ) : null}
      {editing !== null ? <DocumentEditorDialog id={editing} onClose={() => { setEditing(null) }} /> : null}
      {toMail && toMail.document !== null ? (
        <ComposeMailDialog
          context={{ document: toMail.document, order: order.id, client: order.client }}
          defaults={{ subject: t('mail.documentSubject', { number: toMail.number || title(toMail) }), body: t('mail.documentBody', { number: toMail.number || title(toMail) }) }}
          attachments={[{ id: toMail.document, name: toMail.number || title(toMail) }]}
          onClose={() => { setToMail(null) }}
        />
      ) : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('orders.docs.deleteTitle')}
        message={t('orders.docs.deleteMessage', { name: toDelete ? title(toDelete) : '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => {
          if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null); pushToast('success', t('orders.docs.deleted'), undefined, t('orders.docs.deletedHint')) } })
        }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </section>
  )
}
