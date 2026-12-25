import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useIssued } from './hooks'
import { useDocumentSends } from '../mail/hooks'
import { SendDocumentMail } from '../mail/SendDocumentMail'
import { DocumentViewer } from './DocumentViewer'
import { TrashDocument } from './TrashDocument'
import { IssuedDialog } from './IssuedDialog'
import { LetterDrawer } from './LetterDrawer'
import { documentName } from './documentName'
import { DOCUMENT_KINDS, type IssuedDocument, type IssuedFilters } from './types'
import { PageHeader } from '../../shared/ui/PageHeader'
import { FileText } from '../../shared/ui/icons'
import { LinkButton } from '../../shared/ui/LinkButton'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useQueries } from '@tanstack/react-query'
import { listIssued } from './api'

const KIND_VALUES = ['', ...DOCUMENT_KINDS] as const

export const ISSUED_SCHEMA = {
  kind: codecs.oneOf(KIND_VALUES, ''),
  date_from: codecs.date(),
  date_to: codecs.date(),
  search: codecs.string(''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

/** Журнал выданных документов: фильтры в адресе, короткие строки, содержимое и всё остальное - в окне просмотра. */
export function DocumentsPage() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(ISSUED_SCHEMA, { pageKey: 'page' })
  const filters: IssuedFilters = state
  const list = useIssued(filters)
  // вкладки по видам документов: числа с поиском и датами
  const kindCounts = useQueries({
    queries: KIND_VALUES.map((kind) => ({
      queryKey: ['documents', 'kind-count', kind, state.search, state.date_from, state.date_to],
      queryFn: ({ signal }: { signal: AbortSignal }) => listIssued({ ...filters, kind, page: 1, pageSize: 1 }, signal).then((r) => r.count),
    })),
  }).map((q) => q.data)
  const sends = useDocumentSends((list.data?.results ?? []).map((d) => d.id))
  const [letterOpen, setLetterOpen] = useState(false)
  const [issued, setIssued] = useState<IssuedDocument | null>(null)
  const [viewing, setViewing] = useState<IssuedDocument | null>(null)

  const party = (d: IssuedDocument) => d.party || d.client?.name || ''
  const open = (d: IssuedDocument) => (
    <button type="button" className="text-left font-medium name-link" aria-label={t('documents.view.openNamed', { name: documentName(t, d) })} onClick={() => { setViewing(d) }}>
      {t(`documents.kind.${d.kind}`)}
    </button>
  )
  const actions = (d: IssuedDocument) => <span className="flex items-center justify-end gap-0.5"><SendDocumentMail doc={d} sentAt={sends.data?.[String(d.id)]} /><TrashDocument doc={d} size="sm" /></span>
  const columns: Column<IssuedDocument>[] = [
    { key: 'date', header: t('documents.issued.date'), className: 'w-32 whitespace-nowrap text-muted', cell: (d) => <DateTime value={d.issue_date} dateOnly /> },
    { key: 'kind', header: t('documents.issued.kind'), className: 'w-64', cell: open },
    { key: 'client', header: t('documents.issued.client'), cell: party },
    { key: 'actions', header: <span className="sr-only">{t('common.actions')}</span>, headerLabel: t('common.actions'), className: 'w-20', cell: actions },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={FileText} title={t('nav.documents')} hint="documents"
        actions={
          <>
            <WriteButton variant="primary" icon={FileText} permission="documents.create" title={t('documents.letter.hint')} onClick={() => { setLetterOpen(true) }}>
              {t('documents.letter.open')}
            </WriteButton>
          </>
        }
      />
      {(kindCounts[0] ?? 0) > 0 ? (
        <QuickTabs
          label={t('documents.issued.kindTabs')}
          tabs={KIND_VALUES.map((kind, i) => ({ kind, count: kindCounts[i] })).filter(({ kind, count }) => kind === '' || (count ?? 0) > 0 || state.kind === kind).map(({ kind, count }) => ({
            key: kind || 'all', label: kind ? t(`documents.kind.${kind}`) : t('orders.tabAll'), count, active: state.kind === kind, onClick: () => { setState({ kind }) },
          }))}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('documents.issued.searchPlaceholder')} value={state.search} onChange={(e) => { setState({ search: e.target.value }) }} /> </FilterItem>}>
        <FilterItem className="w-48">
          <Select
            label={t('documents.issued.kind')} hideLabel
            value={state.kind}
            placeholder={t('documents.issued.allKinds')}
            options={DOCUMENT_KINDS.map((k) => ({ value: k, label: t(`documents.kind.${k}`) }))}
            onChange={(value) => { setState({ kind: value as typeof state.kind }) }}
          />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('documents.issued.dateFrom')} placeholder={t('documents.issued.dateFrom')} hideLabel value={state.date_from} onChange={(value) => { setState({ date_from: value }) }} />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('documents.issued.dateTo')} placeholder={t('documents.issued.dateTo')} hideLabel value={state.date_to} onChange={(value) => { setState({ date_to: value }) }} />
        </FilterItem>
      </FilterBar>
      <DataTable
        caption={t('nav.documents')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(d) => d.id}
        rowClassName={() => '[&>td]:md:py-1'}
        onRowClick={setViewing}
        mobileRow={(d) => (
          <div className="flex items-center gap-2">
            <div className="min-w-0 grow">
              <div className="flex items-baseline justify-between gap-2 text-sm">{open(d)}<span className="shrink-0 text-xs text-muted"><DateTime value={d.issue_date} dateOnly /></span></div>
              {party(d) ? <div className="truncate text-xs text-muted">{party(d)}</div> : null}
            </div>
            {actions(d)}
          </div>
        )}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={<EmptyState title={t('documents.issued.empty')} hint={t('documents.issued.emptyHint')}><LinkButton to="/orders">{t('common.toOrders')}</LinkButton></EmptyState>}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      {letterOpen ? (
        <LetterDrawer
          onClose={() => { setLetterOpen(false) }}
          onIssued={(doc) => { setLetterOpen(false); setIssued(doc) }}
        />
      ) : null}
      {viewing ? <DocumentViewer key={viewing.id} doc={viewing} onClose={() => { setViewing(null) }} /> : null}
      {issued ? <IssuedDialog doc={issued} onClose={() => { setIssued(null) }} /> : null}
    </div>
  )
}
