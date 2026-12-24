import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { ExcelButton } from '../../shared/ui/ExcelButton'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { IconButton } from '../../shared/ui/IconButton'
import { Check } from '../../shared/ui/icons'
import { PAGE_SIZES, Pagination, type Paginated } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import type { SignupContact } from './api'
import { EcpBadge } from './EcpBadge'
import { usePatchCompany } from './hooks'
import { ManageHeader } from './ManageHeader'

const VIAS = ['telegram', 'whatsapp', 'manual', 'none'] as const
const SCHEMA = {
  search: codecs.string(''),
  via: codecs.oneOf(['', ...VIAS] as const, ''),
  marketing: codecs.oneOf(['', 'true'] as const, ''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

function ApproveButton({ company }: { company: number }) {
  const { t } = useTranslation()
  const patch = usePatchCompany(company)
  return <IconButton icon={Check} label={t('platform.review.approve')} disabled={patch.isPending} onClick={() => { patch.mutate({ review: 'approved' }) }} />
}

/** «Номера»: кто зарегистрировался сам, чем подтверждён телефон и есть ли согласие на рассылку. */
export function ContactsPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.companies.manage'))
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const filter = { search: state.search.trim() || undefined, via: state.via || undefined, marketing: state.marketing || undefined }
  const list = useQuery({
    queryKey: ['platform', 'contacts', state],
    queryFn: ({ signal }) => api.get<Paginated<SignupContact>>('/platform/contacts/', { ...filter, page: state.page, page_size: state.pageSize }, { signal }),
  })
  const phone = (c: SignupContact) => <a href={`tel:${c.phone}`} className="font-medium whitespace-nowrap text-brand-700 hover:underline dark:text-brand-300">{c.phone}</a>
  const via = (c: SignupContact) => <Badge tone={c.verified_via ? 'success' : 'warning'}>{t(`platform.contacts.viaName.${c.verified_via || 'none'}`)}</Badge>
  // подписавший ЭЦП вошёл сам; остальных можно открыть прямо из списка
  const access = (c: SignupContact) => c.ecp && c.review === 'approved' ? <EcpBadge role={c.ecp} /> : c.review ? <span className="inline-flex items-center gap-1"><Badge tone={c.review === 'approved' ? 'success' : c.review === 'pending' ? 'warning' : 'danger'}>{t(`platform.review.${c.review}`)}</Badge>{c.review === 'pending' && c.company_id && canManage ? <ApproveButton company={c.company_id} /> : null}</span> : null
  const columns: Column<SignupContact>[] = [
    { key: 'name', header: t('platform.contacts.name'), cell: (c) => <span className="font-medium">{c.full_name}</span> },
    { key: 'phone', header: t('platform.contacts.phone'), cell: phone },
    { key: 'via', header: t('platform.contacts.via'), cell: via },
    { key: 'company', header: t('platform.contacts.company'), cell: (c) => <span>{c.company}{c.bin || c.person ? <span className="block text-xs text-muted">{[c.person ? t('platform.contacts.person') : '', c.bin].filter(Boolean).join(', ')}</span> : null}</span> },
    { key: 'type', header: t('platform.contacts.type'), cell: (c) => c.activity ? t(`activity.short.${c.activity}`) : null },
    { key: 'access', header: t('platform.contacts.access'), cell: access },
    { key: 'marketing', header: t('platform.contacts.marketing'), cell: (c) => c.marketing ? t('platform.contacts.marketingYes') : null },
    { key: 'date', header: t('platform.contacts.date'), cell: (c) => <DateTime value={c.created_at} dateOnly /> },
  ]
  return (
    <div className="space-y-3">
      <ManageHeader active="contacts" actions={<ExcelButton download={() => api.download('/platform/contacts/export/', filter)} fallbackName="contacts.xlsx" />} />
      <FilterBar
        search={<FilterItem className="w-auto"><TextField label={t('platform.contacts.search')} hideLabel type="search" placeholder={t('platform.contacts.search')} value={state.search} onChange={(e) => { setState({ search: e.target.value }, { replace: true }) }} /></FilterItem>}
        canReset={state.search !== '' || state.via !== '' || state.marketing !== ''}
        onReset={() => { setState({ search: '', via: '', marketing: '' }) }}
      >
        <FilterItem>
          <Select label={t('platform.contacts.via')} hideLabel value={state.via} placeholder={t('platform.contacts.via')} options={VIAS.map((k) => ({ value: k, label: t(`platform.contacts.viaName.${k}`) }))} onChange={(v) => { setState({ via: VIAS.find((k) => k === v) ?? '' }) }} />
        </FilterItem>
        <FilterItem>
          <Select label={t('platform.contacts.marketing')} hideLabel value={state.marketing} placeholder={t('platform.contacts.anyMarketing')} options={[{ value: 'true', label: t('platform.contacts.marketingOnly') }]} onChange={(v) => { setState({ marketing: v === 'true' ? 'true' : '' }) }} />
        </FilterItem>
      </FilterBar>
      <DataTable
        caption={t('platform.manage.tabs.contacts')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(c) => c.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={<EmptyState title={t('platform.contacts.empty')} />}
        mobileRow={(c) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-medium">{c.full_name}</p>
              <p>{phone(c)}</p>
              <p className="truncate text-xs text-muted">{[c.person ? t('platform.contacts.person') : c.company, c.activity ? t(`activity.short.${c.activity}`) : ''].filter(Boolean).join(', ')}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">{via(c)}{c.review === 'approved' && !c.ecp ? null : access(c)}</div>
          </div>
        )}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
    </div>
  )
}
