import { NotSet } from '../../shared/ui/NotSet'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { safeFilename } from '../../shared/api/filename'
import { errorMessage } from '../../shared/api/errors'
import { saveBlob } from '../../shared/api/saveBlob'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { selectableValues, useHandbookValues } from '../../shared/handbooks/useHandbook'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FloatingPanel } from '../../shared/ui/FloatingPanel'
import { FileText, Plus } from '../../shared/ui/icons'
import { DocumentEditorDialog } from '../documents/DocumentPage'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { downloadIssued, listTemplates } from '../documents/api'
import { downloadIssuedPdf } from '../documents/download'
import { useCapabilities } from '../documents/hooks'
import { DocumentPages } from '../documents/DocumentPages'
import { printHtml } from '../documents/print'
import { downloadContractFile, issueContractDocument, removeContractFile, uploadContractFile } from './api'
import { useContracts, useDeleteContract, useSaveContract } from './hooks'
import type { Contract, PartyOwner } from './types'
import { Copy, Download, Ellipsis, Eye, FilePenLine, Pencil, Printer, RefreshCw, Trash2 } from '../../shared/ui/icons'
import { IconButton, WriteIconButton } from '../../shared/ui/IconButton'
import { pushToast } from '../../shared/ui/toast'

type Origin = 'template' | 'file'

interface FormState {
  origin: Origin
  doc_type: string
  template: string
  currency: string
  number: string
  date: string
  status: string
  title: string
  is_default: boolean
  valid_until: string
  comment: string
}

const empty = (): FormState => ({ origin: 'template', doc_type: '', template: '', currency: '', number: '', date: '', status: '', title: '', is_default: false, valid_until: '', comment: '' })

/** Шаблоны компании, из которых собирается документ контрагента. */
function useContractTemplates(enabled: boolean) {
  return useQuery({
    queryKey: ['documents', 'templates', 'party-docs'],
    queryFn: ({ signal }) => listTemplates(signal),
    enabled,
    select: (rows) => rows.filter((x) => x.kind === 'contract' || x.kind === 'carrier_order'),
    staleTime: 60_000,
  })
}

function ContractDialog({ owner, contract, onClose }: { owner: PartyOwner; contract: Contract | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { hasModule, hasPermission } = useSession()
  const save = useSaveContract()
  const qc = useQueryClient()
  const kinds = useHandbookValues('party_document_kind')
  const statuses = useHandbookValues('document_status')
  const currencies = useHandbookValues('currency')
  const templates = useContractTemplates(hasModule('documents') && hasPermission('documents.view'))
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState<FormState>(
    contract
      ? {
          origin: contract.template ? 'template' : contract.has_file ? 'file' : 'template', doc_type: contract.doc_type != null ? String(contract.doc_type) : '',
          template: contract.template != null ? String(contract.template) : '', currency: contract.currency, number: contract.number, date: contract.date,
          status: contract.status != null ? String(contract.status) : '', title: contract.title, is_default: contract.is_default,
          valid_until: contract.valid_until ?? '', comment: contract.comment,
        }
      : { ...empty(), origin: owner.kind === 'client' ? 'template' : 'file' },  // у перевозчика документ по шаблону не формируется - только файл
  )
  const [limited, setLimited] = useState(Boolean(contract?.valid_until))
  const [local, setLocal] = useState<Record<string, string>>({})
  const [uploadError, setUploadError] = useState('')
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => { setForm((f) => ({ ...f, [key]: value })) }
  const permission = owner.kind === 'client' ? 'clients.update' : 'carriers.update'
  const idOpts = (all: typeof kinds.all, current: string) => selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: v.name }))
  const currencyCodes = [...new Set([...selectableValues(currencies.all, null).map((v) => v.code).filter(Boolean), ...(form.currency ? [form.currency] : [])])]

  const submit = () => {
    const errors: Record<string, string> = {}
    if (!form.number.trim()) errors.number = t('errors.requiredField')
    if (!form.date) errors.date = t('errors.requiredField')
    if (form.valid_until && form.date && form.valid_until < form.date) errors.valid_until = t('contracts.untilBeforeDate')
    setLocal(errors)
    if (Object.keys(errors).length > 0) return
    setUploadError('')
    save.mutate(
      {
        id: contract?.id ?? null,
        body: {
          ...(contract ? {} : { [owner.kind]: owner.id }),
          doc_type: form.doc_type ? Number(form.doc_type) : null,
          status: form.status ? Number(form.status) : null,
          template: form.origin === 'template' && form.template ? Number(form.template) : null,
          number: form.number.trim(),
          date: form.date,
          valid_until: form.valid_until || null,
          title: form.title.trim(),
          comment: form.comment,
          currency: form.currency,
          is_default: form.is_default,
        },
      },
      {
        onSuccess: (saved) => {
          if (form.origin === 'file' && file) {
            uploadContractFile(saved.id, file).then(
              () => { void qc.invalidateQueries({ queryKey: ['contracts'] }); onClose() },
              (error: unknown) => { void qc.invalidateQueries({ queryKey: ['contracts'] }); setUploadError(errorMessage(error, t)) },
            )
            return
          }
          onClose()
        },
      },
    )
  }
  const serverField = (name: string): string | undefined => {
    const fields = (save.error as { fields?: Record<string, string[] | string> } | null)?.fields
    const value = fields?.[name]
    return Array.isArray(value) ? value[0] : value
  }
  return (
    <Dialog
      open
      title={contract ? t('contracts.edit') : t('contracts.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={permission} variant="primary" onClick={submit} disabled={save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {save.isError && !serverField('number') && !serverField('valid_until') && !serverField('currency') ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        {uploadError ? <Banner kind="error">{uploadError}</Banner> : null}
        <div className="space-y-3">
          {owner.kind === 'client' ? <div>
            <span className="mb-1 block text-[13px] font-medium text-slate-800 dark:text-slate-100">{t('contracts.source')}</span>
            <SegmentedControl
              label={t('contracts.source')}
              value={form.origin}
              options={[{ value: 'template', label: t('contracts.sourceTemplate') }, { value: 'file', label: t('contracts.sourceFile') }]}
              onChange={(v) => { set('origin', v === 'file' ? 'file' : 'template') }}
            />
          </div> : null}
          {form.origin === 'template' ? (
            <Select
              label={t('contracts.template')}
              value={form.template}
              placeholder={t('common.none')}
              options={(templates.data ?? []).map((x) => ({ value: String(x.id), label: `${x.name} (${x.language})` }))}
              hint={templates.data === undefined ? t('contracts.templatesUnavailable') : undefined}
              onChange={(v) => { set('template', v) }}
            />
          ) : (
            <div>
              <span className="mb-1 block text-[13px] font-medium text-slate-800 dark:text-slate-100">{t('contracts.file')}</span>
              <input ref={fileRef} type="file" aria-label={t('contracts.file')} className="block w-full text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null) }} />
              {contract?.has_file && !file ? (
                <p className="mt-1 flex items-center gap-2 text-xs text-muted">
                  {t('contracts.fileCurrent', { name: contract.file_name })}
                  <Button variant="dangerGhost" onClick={() => { removeContractFile(contract.id).then(() => qc.invalidateQueries({ queryKey: ['contracts'] })).then(onClose, (e: unknown) => { setUploadError(errorMessage(e, t)) }) }}>{t('contracts.removeFile')}</Button>
                </p>
              ) : null}
            </div>
          )}
          <Select label={t('contracts.kind')} value={form.doc_type} placeholder={t('common.none')} options={idOpts(kinds.all, form.doc_type)} onChange={(v) => { set('doc_type', v) }} />
          {currencyCodes.length > 0 ? (
            <Select label={t('contracts.currency')} value={form.currency} placeholder={t('contracts.currencyAny')} hint={t('contracts.currencyHint')} options={currencyCodes.map((c) => ({ value: c, label: c }))} error={serverField('currency')} onChange={(v) => { set('currency', v) }} />
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TextField label={t('contracts.number')} required value={form.number} error={local.number ?? serverField('number')} onChange={(e) => { set('number', e.target.value) }} />
            <DateInput label={t('contracts.date')} required value={form.date} error={local.date} onChange={(v) => { set('date', v) }} />
            <Select label={t('contracts.status')} value={form.status} placeholder={t('common.none')} options={idOpts(statuses.all, form.status)} onChange={(v) => { set('status', v) }} />
          </div>
          <TextField label={t('contracts.titleColumn')} value={form.title} onChange={(e) => { set('title', e.target.value) }} />
          <div>
            <Checkbox label={t('contracts.isDefault')} checked={form.is_default} onChange={(e) => { set('is_default', e.target.checked) }} />
            <p className="ml-11 text-xs text-muted">{t('contracts.isDefaultHint')}</p>
          </div>
          <div>
            <Checkbox label={t('contracts.validUntil')} checked={limited} onChange={(e) => { setLimited(e.target.checked); if (!e.target.checked) set('valid_until', '') }} />
            {limited ? <div className="mt-2 max-w-48"><DateInput label={t('contracts.validUntil')} hideLabel value={form.valid_until} error={local.valid_until ?? serverField('valid_until')} onChange={(v) => { set('valid_until', v) }} /></div> : null}
          </div>
        </div>
        <TextArea label={t('common.comment')} value={form.comment} onChange={(e) => { set('comment', e.target.value) }} />
      </form>
    </Dialog>
  )
}

/** Выпадающее меню «Ещё действия» строки: плавающая панель поверх страницы (таблица её не обрезает), закрывается по клику снаружи и Escape. */
export function RowMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const close = () => { setOpen(false) }
  return (
    <span ref={root} className="relative inline-flex">
      <IconButton size="sm" icon={Ellipsis} label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open) }} />
      <FloatingPanel open={open} anchor={root} onClose={close} align="end" role="menu" className="min-w-52 rounded-control border border-line bg-surface p-1 text-sm shadow-lg">
        {children(close)}
      </FloatingPanel>
    </span>
  )
}

export function MenuItem({ icon: Icon, danger, disabled, onClick, children }: { icon: typeof Copy; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${danger ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950' : 'text-ink hover:bg-surface-2'}`}
    >
      <Icon className="size-4 text-muted" aria-hidden="true" />
      {children}
    </button>
  )
}

/** Просмотр документа: выданный по шаблону - готовая страница (с печатью), загруженный файл - PDF или картинка в окне. */
export function PreviewDialog({ contract, onClose, loadFile = downloadContractFile, onEdit, onDownload }: {
  contract: Contract
  onClose: () => void
  /** Как получить прикреплённый файл (у документов заказа свой адрес). */
  loadFile?: (id: number) => Promise<{ blob: Blob; filename: string | null }>
  /** Есть - в окне появляется «Править» (открыть документ в редакторе). */
  onEdit?: () => void
  onDownload?: () => void
}) {
  const { t } = useTranslation()
  const [content, setContent] = useState<{ kind: 'html'; html: string } | { kind: 'url'; url: string; image: boolean } | { kind: 'none' } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let url = ''
    let alive = true
    const run = async () => {
      try {
        if (contract.document !== null) {
          const { blob } = await downloadIssued(contract.document, 'html')
          const html = await blob.text()
          if (alive) setContent({ kind: 'html', html })
        } else if (contract.has_file) {
          const { blob } = await loadFile(contract.id)
          const type = blob.type
          if (type === 'application/pdf' || type.startsWith('image/')) {
            url = URL.createObjectURL(blob)
            if (alive) setContent({ kind: 'url', url, image: type.startsWith('image/') })
          } else if (alive) setContent({ kind: 'none' })
        } else if (alive) setContent({ kind: 'none' })
      } catch (e) {
        if (alive) setError(errorMessage(e, t))
      }
    }
    void run()
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [contract, t, loadFile])
  return (
    <Dialog
      open
      fullOnMobile
      width="max-w-4xl"
      title={contract.title || contract.template_name || contract.file_name || contract.number}
      onClose={onClose}
      footer={
        <>
          {onEdit ? <IconButton icon={FilePenLine} label={t('contracts.editContent')} onClick={onEdit} /> : null}
          {content?.kind === 'html' ? <IconButton icon={Printer} label={t('contracts.print')} onClick={() => { printHtml(content.html) }} /> : null}
          {onDownload ? <IconButton icon={Download} label={t('contracts.download')} onClick={onDownload} /> : null}
        </>
      }
    >
      {error ? <Banner kind="error">{error}</Banner> : null}
      {!error && content === null ? <Spinner label={t('common.loading')} /> : null}
      {content?.kind === 'html' ? <DocumentPages title={contract.number} html={content.html} /> : null}
      {content?.kind === 'url' && !content.image ? <iframe title={contract.number} src={content.url} className="h-[60vh] w-full rounded-control border border-line" /> : null}
      {content?.kind === 'url' && content.image ? <img src={content.url} alt={contract.number} className="mx-auto max-h-[60vh]" /> : null}
      {content?.kind === 'none' ? <p className="text-sm text-muted">{t('contracts.noPreview')}</p> : null}
    </Dialog>
  )
}

/**
 * Документы стороны (договоры, соглашения, сканы) как в TransPRO: таблица «дата, номер, вид, шаблон, название, действителен,
 * комментарий, создал» и значки справа: скачать, просмотр, пересоздать по шаблону, меню (ссылка, атрибуты, удалить).
 */
export function ContractsPanel({ owner }: { owner: PartyOwner }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const qc = useQueryClient()
  const list = useContracts(owner)
  const remove = useDeleteContract()
  const caps = useCapabilities()
  const [editor, setEditor] = useState<{ contract: Contract | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<Contract | null>(null)
  const [preview, setPreview] = useState<Contract | null>(null)
  const [actionError, setActionError] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const { hasPermission } = useSession()
  const canEditContent = hasPermission('documents.create')
  const permission = owner.kind === 'client' ? 'clients.update' : 'carriers.update'
  const rows = list.data?.results ?? []
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['contracts'] }), qc.invalidateQueries({ queryKey: ['clients'] }), qc.invalidateQueries({ queryKey: ['carriers'] })])
  const issue = useMutation({
    mutationFn: (id: number) => issueContractDocument(id),
    onSuccess: () => { pushToast('success', t('contracts.regenerated')); return refresh() },
    onError: (e) => { setActionError(errorMessage(e, t)) },
  })

  const download = async (c: Contract) => {
    setActionError('')
    try {
      if (c.has_file) {
        const { blob, filename } = await downloadContractFile(c.id)
        saveBlob(blob, safeFilename(filename, c.file_name || c.number))
      } else if (c.document !== null) {
        await downloadIssuedPdf({ id: c.document, number: c.number, format: 'html' }, caps.data?.pdf_available === true)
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
        <WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditor({ contract: null, nonce: Date.now() }) }}>{t('contracts.add')}</WriteButton>
      </div>
      {actionError ? <Banner kind="error">{actionError}</Banner> : null}
      {list.isPending ? <Spinner label={t('common.loading')} /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? <div className="rounded-card border border-line bg-surface"><EmptyState icon={FileText} title={t('contracts.empty')} hint={t('contracts.emptyHint')} /></div> : null}
      {rows.length > 0 ? (
        <>
          <h3 className="text-sm font-semibold">{t('contracts.inCard')} <span className="font-normal text-muted">· {list.data?.count ?? rows.length}</span></h3>
          <div className="overflow-x-auto rounded-card border border-line bg-surface">
            <table className="stack-table w-full text-left text-sm">
              <thead className="border-b border-line text-xs uppercase text-muted">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.date')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.number')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.kind')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.template')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.titleColumn')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.status')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.valid')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('common.comment')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">{t('contracts.createdBy')}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td data-label={t('contracts.date')} className="whitespace-nowrap px-3 py-3">{date(c.date)}</td>
                    <td data-label={t('contracts.number')} className="whitespace-nowrap px-3 py-3 font-mono text-[13px]">{c.number}</td>
                    <td data-label={t('contracts.kind')} className="whitespace-nowrap px-3 py-3">
                      {c.doc_type_name ?? t(`contracts.kinds.${c.kind}`)}
                      {c.currency ? <span className="block text-xs text-muted">{c.currency}</span> : null}
                    </td>
                    <td data-label={t('contracts.template')} className="max-w-44 truncate px-3 py-3 text-muted" title={c.template_name ?? undefined}>{c.template_name ?? (c.has_file ? c.file_name : null)}</td>
                    <td data-label={t('contracts.titleColumn')} className="px-3 py-3">
                      <span className="font-medium">{c.title || c.template_name || c.file_name}</span>
                      {c.is_default ? <span className="mt-1 block"><Badge tone="info">{t('contracts.defaultBadge')}</Badge></span> : null}
                      {c.trips.length > 0 ? (
                        <span className="mt-1 block text-xs">
                          {c.trips.map((tr) => <Link key={tr.id} to={`/trips/${String(tr.id)}`} className="mr-2 name-link">{tr.number}</Link>)}
                          {c.trips_count > c.trips.length ? <span className="text-muted">+{c.trips_count - c.trips.length}</span> : null}
                        </span>
                      ) : null}
                    </td>
                    <td data-label={t('contracts.status')} className="whitespace-nowrap px-3 py-3">{c.status_name ?? <NotSet />}</td>
                    <td data-label={t('contracts.valid')} className="whitespace-nowrap px-3 py-3">
                      {c.valid_until ? date(c.valid_until) : t('contracts.perpetual')}
                      {c.is_expired ? <span className="ml-2"><Badge tone="warning">{t('contracts.expired')}</Badge></span> : null}
                      {c.source === 'imported' ? <span className="ml-2"><Badge>{t('contracts.imported')}</Badge></span> : null}
                    </td>
                    <td data-label={t('common.comment')} className="max-w-48 px-3 py-3 text-xs text-muted">{c.comment}</td>
                    <td data-label={t('contracts.createdBy')} className="whitespace-nowrap px-3 py-3 text-muted">{c.created_by_name}</td>
                    <td data-actions className="px-3 py-3">
                      <span className="flex items-center justify-end gap-0.5">
                        {c.has_file || c.document !== null ? <IconButton size="sm" icon={Download} label={t('contracts.download')} onClick={() => { void download(c) }} /> : null}
                        {c.has_file || c.document !== null ? <IconButton size="sm" icon={Eye} label={t('contracts.preview')} onClick={() => { setPreview(c) }} /> : null}
                        {c.editable && canEditContent ? <IconButton size="sm" icon={FilePenLine} label={t('orders.docs.editContent')} onClick={() => { setEditing(c.document ?? 0) }} /> : null}
                        {owner.kind === 'client' && c.template ? (
                          <WriteIconButton size="sm" permission={permission} icon={RefreshCw} label={c.document ? t('contracts.regenerate') : t('contracts.issue')} disabled={issue.isPending} onClick={() => { setActionError(''); issue.mutate(c.id) }} />
                        ) : null}
                        <RowMenu label={t('contracts.moreActions')}>
                          {(close) => (
                            <>
                              <MenuItem icon={Copy} onClick={() => { copyLink(close) }}>{t('contracts.copyLink')}</MenuItem>
                              <MenuItem icon={Pencil} onClick={() => { close(); setEditor({ contract: c, nonce: Date.now() }) }}>{t('contracts.editAttributes')}</MenuItem>
                              <MenuItem icon={Trash2} danger onClick={() => { close(); setToDelete(c) }}>{t('common.delete')}</MenuItem>
                            </>
                          )}
                        </RowMenu>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      {editor ? <ContractDialog key={editor.nonce} owner={owner} contract={editor.contract} onClose={() => { setEditor(null) }} /> : null}
      {preview ? <PreviewDialog contract={preview} onClose={() => { setPreview(null) }} onEdit={preview.editable && canEditContent ? () => { const id = preview.document ?? 0; setPreview(null); setEditing(id) } : undefined} onDownload={preview.has_file || preview.document !== null ? () => { void download(preview) } : undefined} /> : null}
      {editing !== null ? <DocumentEditorDialog id={editing} onClose={() => { setEditing(null); void refresh() }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('contracts.deleteTitle')}
        message={t('contracts.deleteMessage', { number: toDelete?.number ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </section>
  )
}
