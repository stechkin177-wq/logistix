import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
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
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FileText, Pencil, Plus, Trash2 } from '../../shared/ui/icons'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { listTemplates } from '../documents/api'
import { downloadContractFile, issueContractDocument, removeContractFile, uploadContractFile } from './api'
import { useContracts, useDeleteContract, useSaveContract } from './hooks'
import type { Contract, PartyOwner } from './types'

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
      : empty(),
  )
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label={t('contracts.kind')} value={form.doc_type} placeholder={t('common.none')} options={idOpts(kinds.all, form.doc_type)} onChange={(v) => { set('doc_type', v) }} />
          <div>
            <span className="mb-1 block text-xs font-medium text-muted">{t('contracts.source')}</span>
            <SegmentedControl
              label={t('contracts.source')}
              value={form.origin}
              options={[{ value: 'template', label: t('contracts.sourceTemplate') }, { value: 'file', label: t('contracts.sourceFile') }]}
              onChange={(v) => { set('origin', v === 'file' ? 'file' : 'template') }}
            />
          </div>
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
              <span className="mb-1 block text-xs font-medium text-muted">{t('contracts.file')}</span>
              <input ref={fileRef} type="file" aria-label={t('contracts.file')} className="block w-full text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null) }} />
              {contract?.has_file && !file ? (
                <p className="mt-1 flex items-center gap-2 text-xs text-muted">
                  {t('contracts.fileCurrent', { name: contract.file_name })}
                  <Button variant="dangerGhost" onClick={() => { removeContractFile(contract.id).then(() => qc.invalidateQueries({ queryKey: ['contracts'] })).then(onClose, (e: unknown) => { setUploadError(errorMessage(e, t)) }) }}>{t('contracts.removeFile')}</Button>
                </p>
              ) : null}
            </div>
          )}
          {currencyCodes.length > 0 ? (
            <Select label={t('contracts.currency')} value={form.currency} placeholder={t('contracts.currencyAny')} hint={t('contracts.currencyHint')} options={currencyCodes.map((c) => ({ value: c, label: c }))} error={serverField('currency')} onChange={(v) => { set('currency', v) }} />
          ) : null}
          <TextField label={t('contracts.number')} required value={form.number} error={local.number ?? serverField('number')} onChange={(e) => { set('number', e.target.value) }} />
          <DateInput label={t('contracts.date')} required value={form.date} error={local.date} onChange={(v) => { set('date', v) }} />
          <Select label={t('contracts.status')} value={form.status} placeholder={t('common.none')} options={idOpts(statuses.all, form.status)} onChange={(v) => { set('status', v) }} />
          <TextField label={t('contracts.titleColumn')} value={form.title} onChange={(e) => { set('title', e.target.value) }} />
          <DateInput label={t('contracts.validUntil')} value={form.valid_until} error={local.valid_until ?? serverField('valid_until')} onChange={(v) => { set('valid_until', v) }} />
          <div>
            <Checkbox label={t('contracts.isDefault')} checked={form.is_default} onChange={(e) => { set('is_default', e.target.checked) }} />
            <p className="ml-6 text-xs text-muted">{t('contracts.isDefaultHint')}</p>
          </div>
        </div>
        <TextArea label={t('common.comment')} value={form.comment} onChange={(e) => { set('comment', e.target.value) }} />
      </form>
    </Dialog>
  )
}

/** Документы стороны (договоры, соглашения, сканы): таблица с видом, шаблоном или файлом, статусом, сроком и рейсами. */
export function ContractsPanel({ owner }: { owner: PartyOwner }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const qc = useQueryClient()
  const list = useContracts(owner)
  const remove = useDeleteContract()
  const [editor, setEditor] = useState<{ contract: Contract | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<Contract | null>(null)
  const [actionError, setActionError] = useState('')
  const permission = owner.kind === 'client' ? 'clients.update' : 'carriers.update'
  const rows = list.data?.results ?? []
  const refresh = () => qc.invalidateQueries({ queryKey: ['contracts'] })
  const issue = useMutation({ mutationFn: (id: number) => issueContractDocument(id), onSuccess: refresh, onError: (e) => { setActionError(errorMessage(e, t)) } })

  const download = async (c: Contract) => {
    setActionError('')
    try {
      const { blob, filename } = await downloadContractFile(c.id)
      saveBlob(blob, safeFilename(filename, c.file_name || c.number))
    } catch (error) {
      setActionError(errorMessage(error, t))
    }
  }

  return (
    <Card>
      <CardHeader
        title={t('contracts.title')}
        hint={t('contracts.hint')}
        actions={<WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditor({ contract: null, nonce: Date.now() }) }}>{t('contracts.add')}</WriteButton>}
      />
      {actionError ? <div className="p-4 pb-0"><Banner kind="error">{actionError}</Banner></div> : null}
      {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
      {list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
      {list.data && rows.length === 0 ? <EmptyState icon={FileText} title={t('contracts.empty')} hint={t('contracts.emptyHint')} /> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">{t('contracts.date')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.number')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.kind')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.titleColumn')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.status')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.valid')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.trips')}</th>
                <th className="px-4 py-2 font-medium">{t('contracts.createdBy')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap px-4 py-2">{date(c.date)}</td>
                  <td className="px-4 py-2 font-medium">{c.number}</td>
                  <td className="px-4 py-2">
                    {c.doc_type_name ?? t(`contracts.kinds.${c.kind}`)}
                    {c.currency ? <span className="block text-xs text-muted">{c.currency}</span> : null}
                  </td>
                  <td className="px-4 py-2">
                    {c.title || c.template_name || c.file_name || '—'}
                    {c.is_default ? <span className="ml-2"><Badge tone="success">{t('contracts.defaultBadge')}</Badge></span> : null}
                    {c.template_name && c.title ? <span className="block text-xs text-muted">{t('contracts.template')}: {c.template_name}</span> : null}
                    {c.comment ? <span className="block text-xs text-muted">{c.comment}</span> : null}
                  </td>
                  <td className="px-4 py-2">{c.status_name ?? '—'}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    {c.valid_until ? date(c.valid_until) : t('contracts.perpetual')}
                    {c.is_expired ? <span className="ml-2"><Badge tone="warning">{t('contracts.expired')}</Badge></span> : null}
                    {c.source === 'imported' ? <span className="ml-2"><Badge>{t('contracts.imported')}</Badge></span> : null}
                  </td>
                  <td className="px-4 py-2 text-xs">
                    {c.trips.length === 0
                      ? '—'
                      : c.trips.map((tr) => <Link key={tr.id} to={`/trips/${String(tr.id)}`} className="mr-2 text-brand-700 hover:underline dark:text-brand-300">{tr.number}</Link>)}
                    {c.trips_count > c.trips.length ? <span className="text-muted">+{c.trips_count - c.trips.length}</span> : null}
                  </td>
                  <td className="px-4 py-2 text-xs text-muted">{c.created_by_name ?? '—'}</td>
                  <td className="px-4 py-2">
                    <span className="flex items-center justify-end gap-1">
                      {c.has_file ? <Button variant="ghost" onClick={() => { void download(c) }}>{t('contracts.download')}</Button> : null}
                      {owner.kind === 'client' && c.template && !c.document ? (
                        <WriteButton permission={permission} variant="ghost" disabled={issue.isPending} onClick={() => { setActionError(''); issue.mutate(c.id) }}>{t('contracts.issue')}</WriteButton>
                      ) : null}
                      {c.document ? <Badge tone="info">{t('contracts.issued')}</Badge> : null}
                      <WriteButton permission={permission} variant="ghost" icon={Pencil} aria-label={t('contracts.editNamed', { number: c.number })} onClick={() => { setEditor({ contract: c, nonce: Date.now() }) }} />
                      <WriteButton permission={permission} variant="dangerGhost" icon={Trash2} aria-label={t('contracts.deleteNamed', { number: c.number })} onClick={() => { setToDelete(c) }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editor ? <ContractDialog key={editor.nonce} owner={owner} contract={editor.contract} onClose={() => { setEditor(null) }} /> : null}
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
    </Card>
  )
}
