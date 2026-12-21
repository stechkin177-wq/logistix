import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { Spinner } from '../../shared/ui/Spinner'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Tabs } from '../../shared/ui/Tabs'
import { Archive, ArchiveRestore, Eye } from '../../shared/ui/icons'
import { getOcrImage } from './api'
import { PhotoDialog } from './ImageViewer'
import { ReviewScreen } from './ReviewScreen'
import { SheetView } from './SheetView'
import { useArchiveOcr, useDeleteOcr, useOcrByTrip, useOcrDocTypes, useOcrGroups, useReviewOcr, useUpdateOcr } from './hooks'
import { FUEL_TYPES, OCR_FIELD_KEYS, type OcrDocTypeRow, type OcrDocument, type OcrFieldKey, type OcrStatus, type OcrTripGroup } from './types'
import { DeleteButton } from '../../shared/ui/IconButton'

const STATUSES: OcrStatus[] = ['processing', 'done', 'failed']
const TONE = { processing: 'info', done: 'success', failed: 'danger' } as const
const SCHEMA = {
  q: codecs.string(''),
  status: codecs.oneOf(['', ...STATUSES] as const, ''),
  doc_type: codecs.string(''),
  view: codecs.oneOf(['docs', 'archive'] as const, 'docs'),
  group: codecs.string(''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 20),
}
/** Поля, показываемые в карточке: у чека АЗС расширенный набор, у остальных документов - дата, сумма, заметка. */
const fieldsFor = (handler: string): OcrFieldKey[] =>
  handler === 'sheet' ? [] : handler === 'receipt' ? [...OCR_FIELD_KEYS] : OCR_FIELD_KEYS.filter((k) => k === 'date' || k === 'amount' || k === 'note')

function DocumentDrawer({ doc, types, onClose }: { doc: OcrDocument; types: OcrDocTypeRow[]; onClose: () => void }) {
  const { t } = useTranslation()
  const archive = useArchiveOcr()
  const [photo, setPhoto] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const update = useUpdateOcr()
  const remove = useDeleteOcr()
  const review = useReviewOcr()
  const [docType, setDocType] = useState(doc.doc_type)
  const [values, setValues] = useState<Partial<Record<OcrFieldKey, string>>>(doc.fields)
  const [confirm, setConfirm] = useState(false)
  const handlerOf = (code: string) => types.find((x) => x.code === code)?.handler ?? 'generic'
  const isSheet = handlerOf(doc.doc_type) === 'sheet'
  const keys = fieldsFor(handlerOf(docType))
  const set = (key: OcrFieldKey, value: string) => { setValues({ ...values, [key]: value }) }
  const save = () => {
    const fields: Partial<Record<OcrFieldKey, string>> = {}
    for (const key of keys) fields[key] = values[key] ?? ''
    update.mutate({ id: doc.id, body: { doc_type: docType, fields } }, { onSuccess: onClose })
  }
  return (
    <Dialog fullOnMobile width="max-w-xl"
      open
      title={doc.original_name || t('ocr.document')}
      onClose={onClose}
      busy={update.isPending}
      footer={
        <>
          <DeleteButton permission="ocr.delete" label={t('common.delete')} onClick={() => { setConfirm(true) }} />
          <Button onClick={onClose} disabled={update.isPending}>{t('common.cancel')}</Button>
          {isSheet ? null : <WriteButton permission="ocr.update" variant="primary" onClick={save} disabled={update.isPending}>{update.isPending ? t('common.saving') : t('common.save')}</WriteButton>}
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[doc.status]}>{t(`ocr.statuses.${doc.status}`)}</Badge>
          {doc.engine ? <span className="text-xs text-muted">{t('ocr.engine', { name: t(`ocr.engines.${doc.engine}`, doc.engine) })}</span> : null}
          {doc.has_file ? <Button icon={Eye} onClick={() => { setPhoto(true) }}>{t('ocr.openOriginal')}</Button> : <span className="text-xs text-muted">{t('ocr.noPhoto')}</span>}
          {isSheet && doc.has_file && doc.status === 'done' ? <WriteButton permission="ocr.update" variant="primary" onClick={() => { setReviewing(true) }}>{t('ocr.review_.open')}</WriteButton> : null}
          <WriteButton permission="ocr.update" icon={doc.archived_at ? ArchiveRestore : Archive} disabled={archive.isPending} onClick={() => { archive.mutate({ id: doc.id, archived: !doc.archived_at }, { onSuccess: onClose }) }}>{doc.archived_at ? t('ocr.restore') : t('ocr.toArchive')}</WriteButton>
        </div>
        {doc.source === 'driver_app' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-surface-2 px-3 py-2 text-sm">
            <span>{t('ocr.fromDriver', { driver: doc.driver_name || '-', trip: doc.trip_number || t('ocr.noTrip') })}{doc.route ? ` · ${doc.route}` : ''}{doc.vehicle_plate ? ` · ${doc.vehicle_plate}` : ''}</span>
            <WriteButton permission="ocr.update" disabled={review.isPending} onClick={() => { review.mutate({ id: doc.id, reviewed: doc.reviewed_at === null }, { onSuccess: onClose }) }}>
              {doc.reviewed_at === null ? t('ocr.markReviewed') : t('ocr.unmarkReviewed')}
            </WriteButton>
          </div>
        ) : null}
        {doc.error ? <Banner kind="error">{doc.error}</Banner> : null}
        {update.isError ? <Banner kind="error">{errorMessage(update.error, t)}</Banner> : null}
        {isSheet ? <SheetView sheet={doc.sheet} /> : null}
        {isSheet ? null : <Select label={t('ocr.docType')} value={docType} options={types.filter((x) => (x.is_active || x.code === docType) && x.handler !== 'sheet').map((x) => ({ value: x.code, label: x.name }))} onChange={setDocType} />}
        {isSheet ? null : <p className="text-xs text-muted">{t('ocr.fieldsHint')}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {keys.map((key) =>
            key === 'fuel_type' ? (
              <Select key={key} label={t('ocr.fields.fuel_type')} value={values.fuel_type ?? ''} placeholder="-" options={FUEL_TYPES.map((v) => ({ value: v, label: t(`ocr.fuel.${v}`) }))} onChange={(v) => { set('fuel_type', v) }} />
            ) : (
              <TextField key={key} label={t(`ocr.fields.${key}`)} value={values[key] ?? ''} maxLength={200} onChange={(e) => { set(key, e.target.value) }} hint={key === 'date' ? t('ocr.dateHint') : undefined} />
            ),
          )}
        </div>
        {isSheet ? null : <TextArea label={t('ocr.text')} value={doc.text} readOnly rows={8} />}
      </div>
      {photo ? <PhotoDialog title={doc.doc_type_name} name={doc.original_name} queryKey={['ocr', 'image', doc.id]} load={() => getOcrImage(doc.id)} onClose={() => { setPhoto(false) }} /> : null}
      {reviewing ? <ReviewScreen doc={doc} onClose={() => { setReviewing(false); onClose() }} /> : null}
      <ConfirmDialog
        open={confirm}
        danger
        title={t('ocr.deleteTitle')}
        message={t('ocr.deleteMessage', { name: doc.original_name })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setConfirm(false); remove.reset() }}
        onConfirm={() => { remove.mutate(doc.id, { onSuccess: onClose }) }}
      />
    </Dialog>
  )
}

/** Чип документа в карточке рейса: тип и состояние проверки; нажатие открывает документ. */
function DocChip({ doc, onOpen }: { doc: OcrDocument; onOpen: () => void }) {
  const { t } = useTranslation()
  const failed = doc.status === 'failed'
  const pending = doc.source === 'driver_app' && doc.reviewed_at === null && !doc.archived_at
  const tone = failed ? 'danger' : pending ? 'warning' : 'success'
  const state = failed ? t('ocr.statuses.failed') : doc.status === 'processing' ? t('ocr.statuses.processing') : pending ? t('ocr.toReview') : t('ocr.reviewed')
  return (
    <button type="button" onClick={onOpen} className="flex min-h-11 items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-left text-sm hover:border-brand-600" data-testid="ocr-doc">
      <span className="font-medium">{doc.doc_type_name || t('ocr.document')}</span>
      <Badge tone={tone}>{state}</Badge>
    </button>
  )
}

/** Карточка рейса: водитель и машина, затем номер рейса и маршрут, ниже его документы. */
function TripCard({ group, onOpen }: { group: OcrTripGroup; onOpen: (doc: OcrDocument) => void }) {
  const { t } = useTranslation()
  const who = [group.driver_name, group.vehicle_plate].filter(Boolean).join(' · ')
  const where = group.trip ? [group.trip_number, group.route].filter(Boolean).join(' · ') : t('ocr.noTripHint')
  return (
    <Card className="space-y-3 p-4" data-testid="ocr-trip">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-semibold">{who || t('ocr.noDriver')}</p>
          <p className="text-sm text-muted">{where}</p>
        </div>
        {group.pending > 0 ? <Badge tone="warning">{t('ocr.pending', { count: group.pending })}</Badge> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {group.documents.map((d) => <DocChip key={d.id} doc={d} onOpen={() => { onOpen(d) }} />)}
      </div>
    </Card>
  )
}

/** Вкладка «Документы» раздела «Отчётность»: документы водителей по рейсам (лист, чеки, CMR),
 * проверка офисом, архив. Загрузка идёт из приложения водителя. */
export function OcrDocsTab() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const archived = state.view === 'archive'
  const types = useOcrDocTypes()
  const drivers = useOcrGroups('driver', archived)
  const driver = /^\d+$/.test(state.group) ? Number(state.group) : undefined
  const list = useOcrByTrip({ page: state.page, pageSize: state.pageSize, q: state.q, status: state.status, doc_type: state.doc_type, archived, driver })
  const [open, setOpen] = useState<{ doc: OcrDocument; nonce: number } | null>(null)
  const typeRows = types.data ?? []
  const filtered = state.q !== '' || state.status !== '' || state.doc_type !== '' || state.group !== ''
  return (
    <div className="space-y-3">
      <Tabs variant="pills" label={t('ocr.title')} active={state.view} onChange={(k) => { setState({ view: k === 'archive' ? 'archive' : 'docs', page: 1 }) }} tabs={[{ key: 'docs', label: t('ocr.tabs.docs') }, { key: 'archive', label: t('ocr.tabs.archive') }]} />
      {archived ? <p className="text-xs text-muted">{t('ocr.archiveHint', { days: 180 })}</p> : null}
      <FilterBar
        search={<FilterItem className="w-auto"><TextField label={t('common.search')} hideLabel type="search" placeholder={t('ocr.search')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /></FilterItem>}
        canReset={filtered}
        onReset={() => { setState({ q: '', status: '', doc_type: '', group: '' }) }}
      >
        <FilterItem>
          <Select label={t('ocr.driver')} hideLabel value={state.group} placeholder={t('ocr.driver')} options={(drivers.data?.results ?? []).map((g) => ({ value: String(g.id), label: g.name || t('ocr.groups.noDriver') }))} onChange={(v) => { setState({ group: v }) }} />
        </FilterItem>
        <FilterItem>
          <Select label={t('common.status')} hideLabel value={state.status} placeholder={t('common.status')} options={STATUSES.map((v) => ({ value: v, label: t(`ocr.statuses.${v}`) }))} onChange={(v) => { setState({ status: v as OcrStatus | '' }) }} />
        </FilterItem>
        <FilterItem>
          <Select label={t('ocr.docType')} hideLabel value={state.doc_type} placeholder={t('ocr.docType')} options={typeRows.map((x) => ({ value: x.code, label: x.name }))} onChange={(v) => { setState({ doc_type: v }) }} />
        </FilterItem>
      </FilterBar>
      {list.isPending ? <Spinner /> : list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : list.data.results.length === 0 ? (
        <EmptyState title={archived ? t('ocr.archiveEmpty') : t('ocr.empty')} hint={archived ? undefined : t('ocr.emptyHint')} />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {list.data.results.map((g) => <TripCard key={g.trip ?? 'none'} group={g} onOpen={(doc) => { setOpen({ doc, nonce: Date.now() }) }} />)}
        </div>
      )}
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      {open ? <DocumentDrawer key={open.nonce} doc={open.doc} types={typeRows} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}
